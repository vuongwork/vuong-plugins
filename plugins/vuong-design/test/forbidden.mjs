// shared by the Figma read tests: a read script must not write to the Figma file (no create / set / remove calls)
export const FORBIDDEN = /\bcreate[A-Z]\w*\(|\.set[A-Z]\w*\(|setPluginData|appendChild|\.remove\(/;
