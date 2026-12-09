// Two-letter marker codes for minerals on the map (Finnish names). Every material has its own code, so no two markers look alike.
export const MAT_CODE = {
  soil: 'Mt', sand: 'Hi', clay: 'Sa', gravel: 'So', limestone: 'Kk', granite: 'Gn', coal: 'Ki', iron: 'Ra', copper: 'Ku', tin: 'Ti',
  quartz: 'Kv', silver: 'Ho', bedrock: 'Pk', gold: 'Lk', garnet: 'Gr', soapstone: 'Vu', slate: 'Li', malachite: 'Ma', chalk: 'Lt', schist: 'Kl',
  mud: 'Mu', peat: 'Tu', bogiron: 'Jä', amber: 'Me', bogoak: 'St', marble: 'Mr', lead: 'Ly', zinc: 'Si', fluorite: 'Fl', fossil: 'Fo',
  redsand: 'Ph', sandstone: 'Hk', opal: 'Op',
  ash: 'Tk', basalt: 'Bs', kimberlite: 'Kb', ember: 'He', chalcedony: 'Kd', amethyst: 'Am', obsidian: 'Ob', ancient: 'Mi', topaz: 'To', diamond: 'Tm', magma: 'Mg',
  snow: 'Lu', glacierIce: 'Jk', scheelite: 'Sh',
  nickel: 'Ni', petrifiedWood: 'Kp', cobalt: 'Ko', jade: 'Ja', platinum: 'Pl', meteoricIron: 'Mm', sapphire: 'Sf', breccia: 'Br',
};
// Marker codes of the special finds (drawn on the map icon next to its shape, so they read without colour).
export const SPECIAL_CODE = { geode: 'Ge', pipe: 'Pi' };
// Marker code of the abandoned mine (Hylätty kaivos).
export const ABANDONED_CODE = 'Hy';
// Marker code of the gear cache (Varustekätkö).
export const CACHE_CODE = 'Va';
