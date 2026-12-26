import { fileURLToPath } from 'node:url';

export const gettext = text => text;

export class Extension {
    uuid = 'caffeine@tiagosantosvdl.github.io';
    path = fileURLToPath(new URL('../../../caffeine@patapon.info', import.meta.url));
    preferencesOpened = 0;

    getSettings() {
        return this.testSettings;
    }

    openPreferences() {
        this.preferencesOpened += 1;
    }
}
