import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const dockerfile = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8");
const { engines } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

function validateBase(source, engine) {
  const stages = source
    .split("\n")
    .filter((line) => /^FROM\s/i.test(line))
    .map((line) => line.trim());
  assert.equal(stages.length, 3);
  const base = /^FROM node:(\d+)-alpine@sha256:[a-f0-9]{64} AS base$/.exec(
    stages[0],
  );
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
  assert.throws(() =>
    validateBase(dockerfile.replace("FROM base AS runtime", "FROM alpine:3.25"), engines.node),
  );
  assert.throws(() =>
    validateBase("ARG ALPINE_VERSION=3.25\n" + dockerfile, engines.node),
  );
});

test("reject floating tags, invalid pins and engine drift", () => {
  assert.throws(() =>
    validateBase(dockerfile.replace(/@sha256:[a-f0-9]{64}/, ""), engines.node),
  );
  assert.throws(() =>
    validateBase(dockerfile.replace(/@sha256:[a-f0-9]{64}/, "@sha256:bad"), engines.node),
  );
  assert.throws(() => validateBase(dockerfile, "^99.0.0"));
});
