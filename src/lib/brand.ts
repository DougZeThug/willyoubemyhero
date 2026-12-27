// Nobody Famous, as files. Every picture the brand owns, by the job it does, so a
// swapped asset is one line here and never a hunt through components.
//
// The foil is the WRAPPER and the card back is the BACK OF A CARD. They used to be one
// picture doing both jobs, which made an opened pack deal out little wrappers.

export const BRAND_NAME = "Nobody Famous";

/** The mascot's head: the masthead, an empty avatar. */
export const MASCOT = { src: "/brand/mascot.webp", width: 160, height: 160 } as const;

export const WORDMARK = { src: "/brand/wordmark.webp", width: 560, height: 187 } as const;

/** The pack's printed foil, front face, 2:3. */
export const PACK_FOIL = "/brand/foil.webp";
/** The same foil small enough for the dock and a button. */
export const PACK_FOIL_MINI = "/brand/foil-mini.webp";

/** The back of every card that has no back of its own, 5:7. */
export const CARD_BACK = "/brand/card-back.webp";
export const CARD_BACK_SMALL = "/brand/card-back-small.webp";

/** What the mascot is doing. One at a time, and never on a screen that is only working. */
export const POSES = {
  camera: "/brand/poses/camera.webp",
  cards: "/brand/poses/cards.webp",
  cheer: "/brand/poses/cheer.webp",
  read: "/brand/poses/read.webp",
  shrug: "/brand/poses/shrug.webp",
  sign: "/brand/poses/sign.webp",
} as const;
export type Pose = keyof typeof POSES;
