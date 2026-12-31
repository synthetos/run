// The deployed Worker takes local imports only. A test keeps this equal to pendantStores in contracts.
export const pendantStores: Readonly<{apple:string;google:string}> = Object.freeze({
  apple: '',
  google: '',
});
