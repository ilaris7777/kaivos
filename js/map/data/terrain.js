// Hex terrain types. passable=false blocks travel in the MVP (boat/climbing gear later).
export const TERRAIN = {
  plain:    { passable: true,  color: '#cfe3a0' },
  forest:   { passable: true,  color: '#7fb069' },
  hill:     { passable: true,  color: '#d8c38a' },
  lake:     { passable: false, color: '#6ea8e8' },
  mountain: { passable: false, color: '#9a8f86' },
  sea:      { passable: false, color: '#2f6ea3' },   // map code 2 (Saaristo): everything between the islands
};
