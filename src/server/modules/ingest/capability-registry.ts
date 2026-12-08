import { capabilityFormat } from "../../../shared/media-formats.js";
import { AsyncLocalStorage } from "node:async_hooks";
import type { OperationSelections } from "../../../shared/processing-policy.js";
import { z } from "zod";
import {
  INGESTION_STAGES,
  type CapabilityDescriptor,
  type CapabilityPosition,
  type CapabilityResult,
} from "../../../shared/ingestion-capabilities.js";

export interface Capability {
  descriptor: CapabilityDescriptor;
  input: z.ZodTypeAny;
  output: z.ZodTypeAny;
  configuration: z.ZodTypeAny;
  execute(
    input: unknown,
    config: unknown,
    signal: AbortSignal,
  ): Promise<unknown>;
}

export class CapabilityDisabledError extends Error {}

export interface CapabilitySelection {
  module: string;
  format: string;
  operation: string;
  target?: string;
  before: string[];
  primary: string;
  after: string[];
  configuration?: Record<string, unknown>;
}

export class CapabilityRegistry {
  private disabled = new Set<string>();
  private availability?: () => Promise<string[]>;
  setAvailability(read: () => Promise<string[]>) {
    this.availability = read;
  }
  async refreshAvailability() {
    if (this.availability) this.disabled = new Set(await this.availability());
  }
  private readonly selections = new AsyncLocalStorage<OperationSelections>();
  withSelections<T>(
    selections: OperationSelections | undefined,
    work: () => Promise<T>,
  ) {
    return this.selections.run(selections ?? {}, work);
  }
  validateSelections(
    selections: OperationSelections,
    module: string,
    formats: string[],
  ) {
    for (const [operation, selection] of Object.entries(selections)) {
      for (const format of formats)
        this.resolve({
          operation,
          module,
          format: capabilityFormat(module, format),
          ...selection,
        });
      const descriptor = this.entries.get(selection.primary)?.descriptor;
      if (
        !descriptor ||
        !(
          descriptor.stage === "extraction" ||
          (descriptor.stage === "conversion" &&
            operation === "publication-convert")
        )
      )
        throw new Error("Mandatory core operation cannot be replaced");
    }
  }
  private readonly entries = new Map<string, Capability>();

  register(capability: Capability): void {
    const d = capability.descriptor;
    if (
      !/^[a-z][a-z0-9.-]+$/.test(d.id) ||
      !/^[a-z][a-z0-9.-]+$/.test(d.pluginId) ||
      d.contractVersion !== 1 ||
      !INGESTION_STAGES.includes(d.stage) ||
      !d.operation ||
      !d.modules.length ||
      !d.formats.length ||
      !d.positions.length ||
      this.entries.has(d.id)
    ) {
      throw new Error("Invalid or duplicate capability");
    }
    capability.configuration.parse(d.configuration);
    this.entries.set(d.id, capability);
  }

  list(): CapabilityDescriptor[] {
    return [...this.entries.values()].map(({ descriptor, configuration }) => {
      let configurationSchema: Record<string, unknown> | undefined;
      try {
        configurationSchema = z.toJSONSchema(configuration) as Record<
          string,
          unknown
        >;
      } catch {
        configurationSchema = undefined;
      }
      return {
        ...structuredClone(descriptor),
        configurationSchema,
        ...(this.disabled.has(descriptor.id)
          ? { available: false, unavailableReason: "administratively_disabled" }
          : {}),
      };
    });
  }

  resolve(selection: CapabilitySelection): Capability[] {
    const ids = [...selection.before, selection.primary, ...selection.after];
    if (new Set(ids).size !== ids.length)
      throw new Error("Duplicate selection");
    const positions: CapabilityPosition[] = [
      ...selection.before.map(() => "before" as const),
      "primary",
      ...selection.after.map(() => "after" as const),
    ];
    const selected = ids.map((id, index) => {
      if (this.disabled.has(id))
        throw new CapabilityDisabledError(
          "Selected capability is administratively disabled",
        );
      const capability = this.entries.get(id);
      const d = capability?.descriptor;
      if (
        !capability ||
        !d ||
        !d.available ||
        this.disabled.has(d.id) ||
        d.operation !== selection.operation ||
        (selection.target && !d.targets?.includes(selection.target)) ||
        !d.modules.includes(selection.module) ||
        !d.formats.includes(selection.format) ||
        !d.positions.includes(positions[index]!)
      )
        throw new Error("Incompatible capability selection");
      capability.configuration.parse(
        selection.configuration?.[id] ?? d.configuration,
      );
      return capability;
    });
    const stage = selected[0]?.descriptor.stage;
    for (const [index, capability] of selected.entries()) {
      const d = capability.descriptor;
      if (
        d.stage !== stage ||
        d.dependencies.some((id) => !ids.slice(0, index).includes(id)) ||
        d.incompatibilities.some((id) => ids.includes(id))
      )
        throw new Error("Invalid capability dependency or ordering");
    }
    for (let i = 1; i < selected.length; i++) {
      const previous = z.toJSONSchema(selected[i - 1]!.output, {
          unrepresentable: "any",
        }),
        next = z.toJSONSchema(selected[i]!.input, { unrepresentable: "any" });
      if (previous.type && next.type && previous.type !== next.type)
        throw new Error("Incompatible capability input/output contract");
      const required = next.required ?? [];
      for (const key of required) {
        if (!previous.required?.includes(key))
          throw new Error("Hook output does not guarantee required input");
        const before = previous.properties?.[key],
          after = next.properties?.[key];
        if (
          before &&
          after &&
          typeof before !== "boolean" &&
          typeof after !== "boolean" &&
          before.type &&
          after.type &&
          before.type !== after.type
        )
          throw new Error("Incompatible hook field contract");
      }
    }
    return selected;
  }

  async execute(
    selection: CapabilitySelection,
    input: unknown,
    signal: AbortSignal,
  ): Promise<CapabilityResult[]> {
    await this.refreshAvailability();
    const configured = this.selections.getStore()?.[selection.operation];
    if (configured) {
      this.validateSelections(
        { [selection.operation]: configured },
        selection.module,
        [selection.format],
      );
      selection = { ...selection, ...configured };
    }
    const plan = this.resolve(selection);
    const results: CapabilityResult[] = [];
    let value = input;
    for (const capability of plan) {
      const d = capability.descriptor;
      if (signal.aborted) {
        results.push({
          outcome: "cancelled",
          capabilityId: d.id,
          implementationVersion: d.implementationVersion,
        });
        break;
      }
      const config = capability.configuration.parse(
        selection.configuration?.[d.id] ?? d.configuration,
      );
      const result = await capability.execute(
        capability.input.parse(value),
        config,
        signal,
      );
      if (signal.aborted) throw new Error("Capability execution cancelled");
      value = capability.output.parse(result);
      // JSON round-trip ensures results can be persisted without hidden runtime objects.
      const serialized = JSON.stringify(value);
      if (serialized === undefined)
        throw new Error("Capability output is not serializable");
      value = JSON.parse(serialized);
      results.push({
        outcome: "completed",
        capabilityId: d.id,
        implementationVersion: d.implementationVersion,
        contractVersion: d.contractVersion,
        configurationVersion: d.configurationVersion ?? 1,
        verification: "unverified",
        value,
      });
    }
    return results;
  }
}
