import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const dockerfile = readFileSync(
  new URL("../Dockerfile", import.meta.url),
  "utf8",
);
const { engines } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);
const pinnedBase = /^FROM node:(\d+)-alpine@sha256:[a-f0-9]{64} AS base$/;

function validateBase(source, engine) {
  const stages = source
    .split("\n")
    .filter((line) => /^FROM\s/i.test(line))
    .map((line) => line.trim());
  assert.equal(stages.length, 3);
  const base = pinnedBase.exec(stages[0]);
  assert.ok(base, "Use a stable Node Alpine tag with an immutable index digest");
  const engineMajor = /^\^(\d+)\.\d+\.\d+$/.exec(engine)?.[1];
  assert.equal(engineMajor, base[1]);
  assert.equal(stages[1], "FROM base AS builder");
  assert.equal(stages[2], "FROM base AS runtime");
  assert.doesNotMatch(source, /^ARG (NODE_VERSION|ALPINE_VERSION)=/m);
}

test("builder and runtime share one immutable compatible upstream base", () => {
  validateBase(dockerfile, engines.node);
});

test("accept a newer minimum version within the selected Node major", () => {
  const major = /^\^(\d+)/.exec(engines.node)[1];
  validateBase(dockerfile, `^${major}.1.2`);
});

test("reject independent Alpine stage and unresolved version arguments", () => {
  const incompatible = dockerfile.replace(
    "FROM base AS runtime",
    "FROM alpine:3.25",
  );
  assert.throws(() => validateBase(incompatible, engines.node));
  const interpolated = "ARG ALPINE_VERSION=3.25\n" + dockerfile;
  assert.throws(() => validateBase(interpolated, engines.node));
});

test("reject floating tags, invalid pins and engine drift", () => {
  const floating = dockerfile.replace(/@sha256:[a-f0-9]{64}/, "");
  const malformed = dockerfile.replace(/@sha256:[a-f0-9]{64}/, "@sha256:bad");
  assert.throws(() => validateBase(floating, engines.node));
  assert.throws(() => validateBase(malformed, engines.node));
  assert.throws(() => validateBase(dockerfile, "^99.0.0"));
});
