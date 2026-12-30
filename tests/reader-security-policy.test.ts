import { expect, it } from "vitest";
import Fastify from "fastify";
import helmet from "@fastify/helmet";
import {
  productionContentSecurityPolicy,
  readerHostContentSecurityPolicyHeader,
} from "../src/server/http/content-security-policy.js";

it("permits Readium frames and styles while retaining restrictive script and embedding policy", async () => {
  const app = Fastify();
  try {
    await app.register(helmet, {
      contentSecurityPolicy: productionContentSecurityPolicy,
    });
    app.get("/", async () => "reader");
    const response = await app.inject("/");
    const directives = new Map(
      String(response.headers["content-security-policy"])
        .split(";")
        .map((value) => {
          const [key, ...sources] = value.trim().split(/\s+/);
          return [key, sources];
        }),
    );
    expect(directives.get("frame-src")).toEqual(["'self'", "blob:"]);
    expect(directives.get("style-src")).toContain("blob:");
    expect(directives.get("media-src")).toEqual(["'self'", "blob:"]);
    expect(directives.get("script-src")).toEqual(["'self'"]);
    expect(directives.get("script-src-attr")).toEqual(["'none'"]);
    expect(directives.get("object-src")).toEqual(["'none'"]);
    expect(directives.get("frame-ancestors")).toEqual(["'self'"]);
    expect(directives.get("default-src")).toEqual(["'self'"]);
    expect(response.headers["content-security-policy"]).not.toContain(
      "unsafe-eval",
    );
  } finally {
    await app.close();
  }
});

it("scopes blob script execution strictly to the isolated reader host frame without unsafe-inline or unsafe-eval", () => {
  const directives = new Map(
    readerHostContentSecurityPolicyHeader.split(";").map((value) => {
      const [key, ...sources] = value.trim().split(/\s+/);
      return [key, sources];
    }),
  );
  expect(directives.get("script-src")).toEqual(["'self'", "blob:"]);
  expect(directives.get("script-src-attr")).toEqual(["'none'"]);
  expect(directives.get("object-src")).toEqual(["'none'"]);
  expect(directives.get("frame-ancestors")).toEqual(["'self'"]);
  expect(directives.get("base-uri")).toEqual(["'self'"]);
  expect(directives.get("script-src")).not.toContain("'unsafe-inline'");
  expect(directives.get("script-src")).not.toContain("'unsafe-eval'");
});
