/**
 * Set when a pointer-down lands on an interactive 3D object (an atom or a gizmo handle). The
 * capture-phase box-selection gesture starts before those handlers run and stands down once claimed.
 */
let claimed = false;
export const claimPointer = (): void => { claimed = true; };
export const resetPointerClaim = (): void => { claimed = false; };
export const pointerClaimed = (): boolean => claimed;
