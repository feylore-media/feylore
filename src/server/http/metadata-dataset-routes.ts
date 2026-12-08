import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { z } from "zod";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import { JOB_TYPES } from "../modules/jobs/types.js";
import { datasetImportSchema } from "../../shared/metadata-datasets.js";
import { NotFoundError } from "../../shared/errors.js";

export async function registerMetadataDatasetRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  const service = ctx.metadataRegistry.datasets!;
  app.get("/api/v1/metadata/providers/:key/datasets", async (request) => {
    ctx.authz.require(
      requireAuth(request),
      PERMISSIONS.METADATA_PROVIDERS_READ,
    );
    const { key } = request.params as { key: string };
    return {
      data: {
        retrievalPolicy: await service.retrievalPolicy(key),
        datasets: await service.list(key),
      },
    };
  });
  app.put(
    "/api/v1/metadata/providers/:key/datasets/:dataset/configuration",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
      const { key, dataset } = request.params as {
        key: string;
        dataset: string;
      };
      await service.configure(key, dataset, request.body, user.id);
      return { data: { ok: true } };
    },
  );
  app.post(
    "/api/v1/metadata/providers/:key/datasets/:dataset/check",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
      const { key, dataset } = request.params as {
        key: string;
        dataset: string;
      };
      // Validate registration synchronously; the bounded manifest request runs in a task.
      if (!(await service.list(key)).some((value) => value.id === dataset))
        throw new NotFoundError("Provider dataset not registered");
      const jobId = await ctx.jobs.enqueue(JOB_TYPES.METADATA_DATASET_CHECK, {
        providerKey: key,
        datasetKey: dataset,
        userId: user.id,
      });
      reply.code(202);
      return { data: { jobId } };
    },
  );
  app.post(
    "/api/v1/metadata/providers/:key/datasets/:dataset/import",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
      const { key, dataset } = request.params as {
        key: string;
        dataset: string;
      };
      const body = datasetImportSchema.parse(request.body);
      if (body.source.kind === "local")
        ctx.authz.require(user, PERMISSIONS.STORAGE_READ);
      const versionId = await service.prepare(key, dataset, body);
      const jobId = await ctx.jobs.enqueue(
        JOB_TYPES.METADATA_DATASET_IMPORT,
        { versionId, userId: user.id },
        { singletonKey: `dataset:${versionId}`, priority: "bulk" },
      );
      await service.trackJob(versionId, jobId);
      reply.code(202);
      return { data: { versionId, jobId } };
    },
  );
  app.post(
    "/api/v1/metadata/datasets/:version/retry",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
      const versionId = z
        .uuid()
        .parse((request.params as { version: string }).version);
      await service.assertRetryable(versionId);
      const jobId = await ctx.jobs.enqueue(
        JOB_TYPES.METADATA_DATASET_IMPORT,
        { versionId, userId: user.id },
        { singletonKey: `dataset:${versionId}`, priority: "bulk" },
      );
      await service.trackJob(versionId, jobId);
      reply.code(202);
      return { data: { jobId } };
    },
  );
  app.delete("/api/v1/metadata/datasets/:version", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
    const versionId = z
      .uuid()
      .parse((request.params as { version: string }).version);
    const jobId = await ctx.jobs.enqueue(
      JOB_TYPES.METADATA_DATASET_REMOVE,
      { versionId, userId: user.id },
      { priority: "bulk" },
    );
    reply.code(202);
    return { data: { jobId } };
  });
}
