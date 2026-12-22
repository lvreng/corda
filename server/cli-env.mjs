import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

// The Linux CLI does not inherit GNOME's manual proxy settings. Respect env
// overrides and only mirror an explicitly configured loopback proxy to the requested CLI child.
export async function desktopCliEnv(env = process.env) {
  if (process.platform !== 'linux' || Object.keys(env).some((k) => /^(https?|all)_proxy$/i.test(k))) return env;
  const read = async (schema, key) => {
    const { stdout } = await run('gsettings', ['get', 'org.gnome.system.proxy' + schema, key],
      { timeout: 650, maxBuffer: 1024, env });
    return stdout.trim().replace(/^'|'$/g, '');
  };
  try {
    if (await read('', 'mode') !== 'manual') return env;
    const [host, port] = await Promise.all([read('.https', 'host'), read('.https', 'port')]);
    if (!['127.0.0.1', 'localhost', '::1'].includes(host) ||
        !/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) return env;
    const bypass = new Set([env.NO_PROXY, env.no_proxy, 'localhost,127.0.0.1,::1']
      .filter(Boolean).join(',').split(',').map((v) => v.trim()).filter(Boolean));
    return { ...env, NO_PROXY: [...bypass].join(','), HTTPS_PROXY: `http://${host === '::1' ? '[::1]' : host}:${port}` };
  } catch {
    return env;
  }
}
