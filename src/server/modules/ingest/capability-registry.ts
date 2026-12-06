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
    return [...this.entries.values()].map(({ descriptor }) =>
      structuredClone(descriptor),
    );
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
      const capability = this.entries.get(id);
      const d = capability?.descriptor;
      if (
        !capability ||
        !d ||
        !d.available ||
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
    return selected;
  }

  async execute(
    selection: CapabilitySelection,
    input: unknown,
    signal: AbortSignal,
  ): Promise<CapabilityResult[]> {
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
