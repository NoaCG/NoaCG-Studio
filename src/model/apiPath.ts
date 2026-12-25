// Which paths of a production's data Another system fills (control/anotherSystem.ts).

/** The first segment every path Another system fills starts with. */
export const API_PREFIX = 'api';

export const isApiPath = (path: string | null | undefined): boolean => !!path && path.startsWith(`${API_PREFIX}.`);
