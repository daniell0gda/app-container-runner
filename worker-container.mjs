import { assertWorkerKvm } from "./worker-kvm.mjs";

// Keep lifecycle operations testable without a Docker daemon. Hardware is
// checked before restarting or replacing an existing worker, and before create.
export async function ensureWorkerContainer(docker, existing, createOptions, kvmOptions) {
  let container;
  let info;
  if (existing) {
    container = docker.getContainer(existing.Id);
    info = await container.inspect();
    assertWorkerKvm(info, kvmOptions);
    const current = info.Config?.Image || info.Image || "";
    if (current && current !== createOptions.Image) {
      try {
        if (info.State?.Running) await container.stop({ t: 10 });
      } catch {
        /* best-effort */
      }
      await container.remove({ force: true });
      info = undefined;
    }
  }

  if (!info) {
    assertWorkerKvm({ Name: createOptions.name, HostConfig: createOptions.HostConfig }, kvmOptions);
    container = await docker.createContainer(createOptions);
    info = await container.inspect();
    assertWorkerKvm(info, kvmOptions);
  }
  if (!info.State.Running) {
    await container.start();
    info = await container.inspect();
    assertWorkerKvm(info, kvmOptions);
  }
  return info;
}
