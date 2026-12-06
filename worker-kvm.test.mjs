import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { assertWorkerKvm, validateWorkerKvmProfiles, workerKvmOptions } from "./worker-kvm.mjs";

const env = { RUNNER_KVM_GID: "107" };

test("profiles without KVM add no device or supplementary group", () => {
  assert.deepEqual(workerKvmOptions({}, {}), {});
  assert.deepEqual(workerKvmOptions({ kvm: false }, env), {});
  assert.deepEqual(workerKvmOptions({}, { RUNNER_KVM_GID: "invalid" }), {});
});

test("KVM grants only read/write /dev/kvm and the explicit host supplementary GID", () => {
  assert.deepEqual(workerKvmOptions({ kvm: true }, env), {
    Devices: [{ PathOnHost: "/dev/kvm", PathInContainer: "/dev/kvm", CgroupPermissions: "rw" }],
    GroupAdd: ["107"]
  });
});

test("KVM rejects non-boolean profile values", () => {
  for (const kvm of [null, "true", 1, 0, [], {}, "/dev/kvm"]) {
    assert.throws(() => workerKvmOptions({ kvm }, env), /profile.kvm must be boolean/);
  }
});

test("KVM requires a canonical non-root numeric GID from the host launcher", () => {
  for (const gid of [undefined, null, 107, "", "0", "-1", "1.5", "001", "root", "107:107", " 107", "107 ", "1e2", "4294967295"]) {
    assert.throws(() => workerKvmOptions({ kvm: true }, { RUNNER_KVM_GID: gid }), /RUNNER_KVM_GID.*numeric host GID/);
  }
  for (const gid of ["1", "4294967294"]) {
    assert.deepEqual(workerKvmOptions({ kvm: true }, { RUNNER_KVM_GID: gid }).GroupAdd, [gid]);
  }
});

test("arbitrary device, group and privileged profile settings fail closed", () => {
  const settings = {
    devices: ["/dev/kvm"], Devices: [{ PathOnHost: "/dev/mem" }],
    deviceRequests: [], DeviceRequests: [], deviceCgroupRules: ["a"], DeviceCgroupRules: [],
    groupAdd: ["root"], GroupAdd: ["0"], kvmGroup: 107,
    privileged: true, Privileged: false, HostConfig: { Devices: [] }
  };
  for (const [field, value] of Object.entries(settings)) {
    assert.throws(() => workerKvmOptions({ kvm: true, [field]: value }, env), /is not supported/);
  }
  for (const profile of [null, [], "kvm"]) {
    assert.throws(() => workerKvmOptions(profile, env), /profile must be an object/);
  }
});

test("startup validates every profile and names the invalid profile", () => {
  assert.doesNotThrow(() => validateWorkerKvmProfiles({ ordinary: {}, android: { kvm: true } }, env));
  assert.throws(() => validateWorkerKvmProfiles({ ordinary: {}, android: { kvm: true } }, {}), /profile android:.*RUNNER_KVM_GID/);
  assert.throws(() => validateWorkerKvmProfiles({ android: { kvm: "true" } }, env), /profile android:.*must be boolean/);
});

test("reuse accepts exactly the configured KVM device and group", () => {
  const expected = workerKvmOptions({ kvm: true }, env);
  assert.doesNotThrow(() => assertWorkerKvm({ HostConfig: { ...expected, Privileged: false } }, expected));
  assert.doesNotThrow(() => assertWorkerKvm({ HostConfig: { Devices: null, GroupAdd: null, Privileged: false } }, {}));
});

test("reuse refuses missing, changed or broader hardware access with recreate guidance", () => {
  const expected = workerKvmOptions({ kvm: true }, env);
  const device = expected.Devices[0];
  const invalid = [
    {}, { ...expected, Devices: [] }, { ...expected, GroupAdd: [] },
    { ...expected, GroupAdd: ["108"] }, { ...expected, GroupAdd: ["107", "0"] },
    { ...expected, Devices: [{ ...device, CgroupPermissions: "rwm" }] },
    { ...expected, Devices: [{ ...device, PathOnHost: "/dev/mem" }] },
    { ...expected, Devices: [{ ...device, PathInContainer: "/dev/other" }] },
    { ...expected, Devices: [device, device] }, { ...expected, Privileged: true },
    { ...expected, DeviceRequests: [{ Count: -1 }] }, { ...expected, DeviceCgroupRules: ["a"] }
  ];
  for (const HostConfig of invalid) {
    assert.throws(() => assertWorkerKvm({ HostConfig }, expected), /Release this workspace with remove: true.*recreate/);
  }
  assert.throws(() => assertWorkerKvm({}, expected), /Release this workspace/);
});

test("turning KVM off refuses a worker that retains the revoked device/group", () => {
  assert.throws(() => assertWorkerKvm({ HostConfig: workerKvmOptions({ kvm: true }, env) }, {}), /Release this workspace/);
});

test("Piwotworki profile preserves the workspace/JDK/Android image contract", async () => {
  const { shared, profiles } = JSON.parse(await readFile(new URL("./profiles.json", import.meta.url), "utf8"));
  const profile = profiles.piwotworki;
  assert.equal(profile.image, "piwotworki-dev:latest");
  assert.equal(profile.user, "950:950");
  assert.equal(profile.kvm, true);
  assert.equal(profile.hostRepoRoot, "/mnt/nas_ssd/quick_access_for_pc/hermes/piwotworki-priv");
  assert.equal(shared.defaultWorkerWorkspaceRoot, "/workspaces");
  assert.deepEqual(profile.resources, { memory: "8g", cpus: 4 });
  assert.deepEqual(profile.mounts, [
    { sourceFromShared: "hostWorkspaceRoot", target: "/workspaces", readOnly: false },
    { sourceFromProfile: "hostRepoRoot", target: "/workspace/piwotworki", readOnly: true }
  ]);
  assert.deepEqual(profile.env, { NODE_ENV: "development", ANDROID_HOME: "/opt/android-sdk" });
  for (const executable of ["node", "npm", "npx", "java", "adb", "emulator", "sdkmanager", "avdmanager"]) {
    assert.ok(profile.allowedExecutables.includes(executable));
  }
  for (const executable of ["sh", "bash", "dash", "zsh"]) {
    assert.equal(profile.allowedExecutables.includes(executable), false);
  }
  for (const [name, other] of Object.entries(profiles)) {
    if (name !== "piwotworki") assert.deepEqual(workerKvmOptions(other, env), {});
  }
});
