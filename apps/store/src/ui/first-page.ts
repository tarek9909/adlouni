/**
 * Whether the first page a visitor sees has been shown. The server drew that page, so its parts
 * appear at once; parts drawn later (another page, Load more) animate in. Layout marks it once the
 * first page is on screen. Kept in its own module so the layout does not pull the product card
 * into the first download.
 */
let shown = false;
export const markFirstPageShown = () => {
  shown = true;
};
export const isFirstPageShown = () => shown;
