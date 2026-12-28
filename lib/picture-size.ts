/** Which of the server's sizes suits a place `css` pixels wide. "Use less data" takes the smallest. */
export function pictureWidth(css: number, ratio: number, less: boolean) {
  const need = less ? 0 : css * Math.min(ratio, 2)
  return need <= 360 ? 360 : need <= 720 ? 720 : 1080
}
