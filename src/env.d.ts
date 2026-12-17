// The build variant (02 §6): set by the Vite modes in .env.alpha, .env.graybox and .env.e2e.
interface ImportMetaEnv {
  readonly VITE_BUILD?: 'graybox' | 'alpha' | 'dressed';
}
