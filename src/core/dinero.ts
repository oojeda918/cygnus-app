// Dinero en pesos enteros (data-model v2). Formato colombiano: $4.000
export const formatoPesos = (valor: number): string => {
  if (!Number.isInteger(valor)) throw new Error('El dinero se maneja en pesos enteros');
  const signo = valor < 0 ? '-' : '';
  return `${signo}$${Math.abs(valor).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
};
