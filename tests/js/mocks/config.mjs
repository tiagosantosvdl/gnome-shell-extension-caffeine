// Version of the running Shell. The extension reads it when it is loaded, so a
// test for another version calls setVersion() before its first import.
export let PACKAGE_VERSION = '50.1';

export function setVersion(version) {
    PACKAGE_VERSION = version;
}
