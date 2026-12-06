// Operator-only hardware access. Requests and Compose services cannot select devices.
const kvmPath = "/dev/kvm";
const unsupportedFields = [
  "devices", "Devices", "deviceRequests", "DeviceRequests",
  "deviceCgroupRules", "DeviceCgroupRules", "groupAdd", "GroupAdd",
  "privileged", "Privileged", "HostConfig", "kvmGroup"
];

export function workerKvmOptions(profile, env = process.env) {
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
    throw Error("profile must be an object");
  }
  for (const field of unsupportedFields) {
    if (Object.hasOwn(profile, field)) {
      throw Error(`profile.${field} is not supported; use only profile.kvm and host-managed RUNNER_KVM_GID`);
    }
  }
  if (profile.kvm !== undefined && typeof profile.kvm !== "boolean") {
    throw Error("profile.kvm must be boolean");
  }
  if (!profile.kvm) return {};

  // Supplied by run_runner.sh on the Docker host, never stat the runner's /dev/kvm.
  const gid = env.RUNNER_KVM_GID;
  if (typeof gid !== "string" || !/^[1-9][0-9]*$/.test(gid) || Number(gid) > 4294967294) {
    throw Error("KVM requires RUNNER_KVM_GID to be a non-root numeric host GID (1..4294967294); launch on the Docker host with run_runner.sh");
  }
  return {
    Devices: [{ PathOnHost: kvmPath, PathInContainer: kvmPath, CgroupPermissions: "rw" }],
    GroupAdd: [gid]
  };
}

export function validateWorkerKvmProfiles(profiles, env = process.env) {
  for (const [name, profile] of Object.entries(profiles)) {
    try {
      workerKvmOptions(profile, env);
    } catch (error) {
      throw Error(`profile ${name}: ${error.message}`);
    }
  }
}

function sameDevices(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length && actual.every(
    (device, index) => device?.PathOnHost === expected[index].PathOnHost &&
      device?.PathInContainer === expected[index].PathInContainer &&
      device?.CgroupPermissions === expected[index].CgroupPermissions
  );
}

function hasEntries(value) {
  return value != null && (!Array.isArray(value) || value.length > 0);
}

// A previously created worker keeps its HostConfig after a runner/profile restart.
// Refuse stale access rather than running unaccelerated, retaining revoked KVM,
// or silently replacing a container that may still hold useful debugging state.
export function assertWorkerKvm(info, expected) {
  const config = info.HostConfig;
  const groups = config?.GroupAdd ?? [];
  const expectedGroups = expected.GroupAdd || [];
  if (config && (config.Privileged === undefined || config.Privileged === false) &&
      !hasEntries(config.DeviceRequests) && !hasEntries(config.DeviceCgroupRules) &&
      sameDevices(config.Devices ?? [], expected.Devices || []) &&
      Array.isArray(groups) && groups.length === expectedGroups.length &&
      groups.every((group, index) => group === expectedGroups[index])) return;

  throw Error(
    `worker ${info.Name || info.Id || "unknown"} has a device/KVM group configuration that does not match the operator profile. ` +
    "Release this workspace with remove: true, then ensure it again to recreate the worker with the configured /dev/kvm access and RUNNER_KVM_GID."
  );
}
