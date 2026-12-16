// The brand of this copy of the Journey. Change it here; journey.js reads nothing else about the company.
//
// logo: leave both null to show the name as a text wordmark. To use the official logo, put the files from your
// brand portal into assets/ and name them here: "light" is shown on the light theme (usually the blue logo),
// "dark" on the dark theme (usually the white logo). SVG or PNG.
// legal: the copyright / member firm line your brand guidelines ask for; it is shown under the gap analysis and on
// the last slide. Left empty, nothing is shown.
export const BRAND = {
  name: 'KPMG',
  product: 'QuickDev Journey',
  logo: { light: 'assets/kpmg-logo-blue.svg', dark: 'assets/kpmg-logo-white.svg' }, // set both to null to show the name as text
  legal: '',
  theme: 'light', // the theme the page opens with the first time: 'light' or 'dark'. Also change the fallback in index.html.
}
