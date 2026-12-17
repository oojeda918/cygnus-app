import { ENTORNO } from './config';

// Punto de entrada. Las pantallas (src/pantallas) se agregan en los bloques C–G.
// Regla A5: solo textContent / createElement.
const app = document.getElementById('app');
if (app) {
  const titulo = document.createElement('h1');
  titulo.textContent = 'Cygnus';
  const texto = document.createElement('p');
  texto.textContent = `En construcción · entorno: ${ENTORNO}`;
  app.append(titulo, texto);
}
