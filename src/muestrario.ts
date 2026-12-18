// Muestrario de componentes base (T016) con datos demo: para verlos en el celular y para las pruebas.
import { avisoError } from './ui/aviso';
import { botonCamara } from './ui/camara';
import { el } from './ui/dom';
import { indicadorEstado } from './ui/estado';
import { campoMonto } from './ui/monto';
import { planilla } from './ui/planilla';

const app = document.getElementById('app')!;
const estado = indicadorEstado();
const monto = campoMonto({ etiqueta: '¿Cuánto pagaste?' });
const aviso = avisoError();
const fotoInfo = el('p', { atributos: { 'data-foto': '' } }, 'Sin foto');
const camara = botonCamara({
  etiqueta: 'Tomar foto del recibo',
  alTomar: (f) => { fotoInfo.textContent = `Foto lista · ${f.ancho}×${f.alto} · ${Math.round(f.blob.size / 1024)} KB`; },
});
const conteo = planilla({
  titulo: 'Conteo (demo)',
  filas: [
    { id: 'poker', nombre: 'Poker', precio: 4000 },
    { id: 'aguila', nombre: 'Águila', precio: 4000 },
    { id: 'media', nombre: 'Aguardiente media', precio: 45000 },
  ],
});
const guardar = el('button', {
  clase: 'boton',
  atributos: { type: 'button' },
  al: {
    click: () => {
      if (monto.valor() === null) { aviso.mostrar('Escribe cuánto pagaste.'); return; }
      aviso.mostrar(null);
      estado.fijar('guardando');
      setTimeout(() => estado.fijar('guardado'), 400);
    },
  },
}, 'Guardar');
const sinSenal = el('button', { clase: 'enlace', atributos: { type: 'button' }, al: { click: () => estado.fijar('sin_senal', 2) } }, 'Simular sin señal');

app.append(
  el('h1', {}, 'Muestrario'),
  el('p', {}, 'Componentes base con datos de ejemplo.'),
  estado.raiz,
  el('section', { clase: 'tarjeta' }, monto.raiz, camara.raiz, fotoInfo, aviso.raiz, guardar, sinSenal),
  conteo.raiz,
);
