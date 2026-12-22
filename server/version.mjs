import manifest from '../package.json' with { type: 'json' };

export const CORDA_VERSION = manifest.version;
