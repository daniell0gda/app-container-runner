import test from "node:test";
import assert from "node:assert/strict";
import { ensureWorkerContainer } from "./worker-container.mjs";
import { workerKvmOptions } from "./worker-kvm.mjs";

const image = "piwotworki-dev:latest";
const kvm = workerKvmOptions({ kvm: true }, { RUNNER_KVM_GID: "107" });

function options(hardware = {}) {
  return { name: "worker", Image: image, HostConfig: { Privileged: false, ...hardware } };
}

function inspection(hardware = {}, running = true) {
  return { Id: "worker-id", Name: "/worker", Config: { Image: image }, State: { Running: running }, HostConfig: { Privileged: false, ...hardware } };
}

function fakeDocker(initial) {
  const calls = { created: [], started: 0, stopped: 0, removed: 0 };
  let info = initial;
  const container = {
    inspect: async () => structuredClone(info),
    start: async () => { calls.started += 1; info.State.Running = true; },
    stop: async () => { calls.stopped += 1; info.State.Running = false; },
    remove: async () => { calls.removed += 1; }
  };
  return {
    calls,
    getContainer: () => container,
    createContainer: async (config) => {
      calls.created.push(structuredClone(config));
      info = inspection(config.HostConfig, false);
      info.Config.Image = config.Image;
      return container;
    }
  };
}

test("Docker create for an ordinary profile has no devices or supplementary groups", async () => {
  const docker = fakeDocker();
  const info = await ensureWorkerContainer(docker, undefined, options(), {});
  assert.equal(info.State.Running, true);
  assert.equal(docker.calls.created.length, 1);
  const config = docker.calls.created[0].HostConfig;
  assert.equal(config.Privileged, false);
  assert.equal(Object.hasOwn(config, "Devices"), false);
  assert.equal(Object.hasOwn(config, "GroupAdd"), false);
});

test("Docker create for a KVM profile passes only the fixed device and host GID", async () => {
  const docker = fakeDocker();
  await ensureWorkerContainer(docker, undefined, options(kvm), kvm);
  assert.deepEqual(docker.calls.created[0].HostConfig, { Privileged: false, ...kvm });
  assert.equal(docker.calls.started, 1);
});

test("a correctly configured running KVM worker is reused without mutation", async () => {
  const docker = fakeDocker(inspection(kvm));
  await ensureWorkerContainer(docker, { Id: "worker-id" }, options(kvm), kvm);
  assert.deepEqual(docker.calls, { created: [], started: 0, stopped: 0, removed: 0 });
});

test("a correctly configured stopped worker can be restarted", async () => {
  const docker = fakeDocker(inspection(kvm, false));
  await ensureWorkerContainer(docker, { Id: "worker-id" }, options(kvm), kvm);
  assert.equal(docker.calls.started, 1);
  assert.equal(docker.calls.created.length, 0);
});

test("stale KVM workers are refused before start, reuse or automatic replacement", async () => {
  for (const running of [true, false]) {
    for (const hardware of [{}, { ...kvm, GroupAdd: ["108"] }, { ...kvm, Devices: [] }]) {
      const docker = fakeDocker(inspection(hardware, running));
      await assert.rejects(ensureWorkerContainer(docker, { Id: "worker-id" }, options(kvm), kvm), /Release this workspace with remove: true/);
      assert.deepEqual(docker.calls, { created: [], started: 0, stopped: 0, removed: 0 });
    }
  }
});

test("revoked KVM or a privileged existing worker is not reused", async () => {
  for (const hardware of [kvm, { Privileged: true }]) {
    const docker = fakeDocker(inspection(hardware));
    await assert.rejects(ensureWorkerContainer(docker, { Id: "worker-id" }, options(), {}), /Release this workspace/);
    assert.deepEqual(docker.calls, { created: [], started: 0, stopped: 0, removed: 0 });
  }
});

test("device mismatch is refused even when the image would otherwise be replaced", async () => {
  const old = inspection();
  old.Config.Image = "old-image:latest";
  const docker = fakeDocker(old);
  await assert.rejects(ensureWorkerContainer(docker, { Id: "worker-id" }, options(kvm), kvm), /Release this workspace/);
  assert.equal(docker.calls.removed, 0);
});

test("safe workers retain the existing image-change recreation behavior", async () => {
  const old = inspection(kvm);
  old.Config.Image = "old-image:latest";
  const docker = fakeDocker(old);
  await ensureWorkerContainer(docker, { Id: "worker-id" }, options(kvm), kvm);
  assert.equal(docker.calls.stopped, 1);
  assert.equal(docker.calls.removed, 1);
  assert.equal(docker.calls.created.length, 1);
  assert.equal(docker.calls.started, 1);
});

test("unsafe create options fail before Docker receives a create request", async () => {
  const docker = fakeDocker();
  await assert.rejects(ensureWorkerContainer(docker, undefined, options({ Privileged: true }), {}), /does not match/);
  assert.equal(docker.calls.created.length, 0);
});
