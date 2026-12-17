import { afterAll, beforeAll, expect, it } from "vitest";
import { ctcPolicySchema } from "../src/shared/storyteller-ctc.js";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";

let test: IngestTestContext;
beforeAll(async () => {
  test = await createIngestTestContext(
    `profile-snapshot-${randomUUID()}@test.local`,
    true,
  );
});
afterAll(async () => {
  await destroyIngestTestContext(test);
  await Promise.all(
    [test.ingestRoot, test.libraryRoot].map((directory) =>
      fs.rm(directory, { recursive: true, force: true }),
    ),
  );
});

async function waitForSnapshot(id: string) {
  for (let attempt = 0; attempt < 300; attempt++) {
    const item = await test.ctx.ingest.items.getById(id);
    if (item?.policySnapshot) return item.policySnapshot;
    if (item?.terminalState) throw new Error(`Intake failed: ${item.error}`);
    await delay(100);
  }
  throw new Error("Timed out waiting for intake policy snapshot");
}

it("keeps Quick Import as the default and freezes an explicitly selected profile", async () => {
  const prior = await test.ctx.processing.getProfiles();
  const profileId = `snapshot-${Date.now()}`;
  const document = await test.ctx.processing.putProfiles({
    ...prior,
    profiles: [
      ...prior.profiles,
      {
        id: profileId,
        version: 1,
        name: "Snapshot profile",
        enabled: true,
        priority: 10000,
        formats: ["epub"],
        modules: ["books"],
        mountIds: [],
        overrides: {
          metadataProcessingEnabled: false,
          readAlong: {
            enabled: true,
            ctc: ctcPolicySchema.parse({ mode: "precomputed" }),
          },
        },
      },
    ],
  });
  try {
    const bytes = await buildMinimalEpub({ title: "Frozen policy" });
    const quickUpload = randomUUID();
    const quickStored = await test.ctx.ingest.storeUploadFile({
      uploadId: quickUpload,
      filename: "quick-default.epub",
      data: bytes,
      storageLocationId: test.ingestStorageId,
    });
    const quick = await test.ctx.ingest.reconcileUpload({
      uploadId: quickUpload,
      storageLocationId: test.ingestStorageId,
      relativePath: quickStored.relativePath,
      originalFilename: quickStored.safeName,
      size: quickStored.size,
      checksum: quickStored.checksum,
      userId: test.userId,
      targetLibraryId: test.libraryId,
    });
    const defaultSnapshot = await waitForSnapshot(quick.item.id);
    expect(defaultSnapshot.profile ?? null).toBeNull();
    expect(defaultSnapshot.processing).toMatchObject({
      metadataProcessingEnabled: true,
      conversion: { enabled: false, target: null },
      sourceRetirement: "preserve",
    });

    const uploadId = randomUUID();
    const stored = await test.ctx.ingest.storeUploadFile({
      uploadId,
      filename: "profile.epub",
      data: bytes,
      storageLocationId: test.ingestStorageId,
    });
    const first = await test.ctx.ingest.reconcileUpload({
      uploadId,
      storageLocationId: test.ingestStorageId,
      relativePath: stored.relativePath,
      originalFilename: stored.safeName,
      size: stored.size,
      checksum: stored.checksum,
      userId: test.userId,
      targetLibraryId: test.libraryId,
      presetId: profileId,
    });
    await test.ctx.processing.putProfiles({
      ...document,
      profiles: document.profiles.map((profile) =>
        profile.id === profileId
          ? {
              ...profile,
              version: 2,
              overrides: {
                metadataProcessingEnabled: true,
                readAlong: {
                  enabled: true,
                  ctc: ctcPolicySchema.parse({ mode: "remote" }),
                },
              },
            }
          : profile,
      ),
    });
    const frozen = await waitForSnapshot(first.item.id);
    expect(frozen.profile).toEqual({ id: profileId, version: 1 });
    expect(frozen.processing).toMatchObject({
      readAlong: { enabled: true, ctc: { mode: "precomputed" } },
      conversion: { enabled: false, target: null },
      sourceRetirement: "preserve",
    });
    expect(
      (frozen.processing as { metadataProcessingEnabled: boolean })
        .metadataProcessingEnabled,
    ).toBe(false);

    const secondUpload = randomUUID();
    const secondStored = await test.ctx.ingest.storeUploadFile({
      uploadId: secondUpload,
      filename: "override.epub",
      data: bytes,
      storageLocationId: test.ingestStorageId,
    });
    const second = await test.ctx.ingest.reconcileUpload({
      uploadId: secondUpload,
      storageLocationId: test.ingestStorageId,
      relativePath: secondStored.relativePath,
      originalFilename: secondStored.safeName,
      size: secondStored.size,
      checksum: secondStored.checksum,
      userId: test.userId,
      targetLibraryId: test.libraryId,
      presetId: profileId,
    });
    const overridden = await waitForSnapshot(second.item.id);
    expect(overridden.profile).toEqual({ id: profileId, version: 2 });
    expect(overridden.processing).toMatchObject({
      metadataProcessingEnabled: true,
      readAlong: { enabled: true, ctc: { mode: "remote", automatic: false } },
      conversion: { enabled: false, target: null },
      sourceRetirement: "preserve",
    });
  } finally {
    const current = await test.ctx.processing.getProfiles();
    await test.ctx.processing.putProfiles({
      ...current,
      profiles: current.profiles.filter((profile) => profile.id !== profileId),
    });
  }
});
