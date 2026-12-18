// Cifra el token de renovación con la llave del celular (k_disp), que solo entrega el servidor con el PIN correcto.
export interface Cifrado { iv: string; datos: string }

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const desdeB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function llave(kB64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', desdeB64(kB64), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function cifrar(kB64: string, texto: string): Promise<Cifrado> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const datos = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await llave(kB64), new TextEncoder().encode(texto));
  return { iv: b64(iv), datos: b64(datos) };
}

export async function descifrar(kB64: string, c: Cifrado): Promise<string> {
  const plano = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: desdeB64(c.iv) }, await llave(kB64), desdeB64(c.datos));
  return new TextDecoder().decode(plano);
}
