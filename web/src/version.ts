import { version } from '../package.json';

export const appVersion = version;
export const release = version.split('.').slice(0, 2).join('.');
