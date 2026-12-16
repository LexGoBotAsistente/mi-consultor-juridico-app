'use strict';
// Biblioteca normativa — fuentes de la fase de Acceso inclusivo (agentes 35 a 40).
// Todas inician en 'pendiente_verificacion': una abogada confirma existencia, vigencia,
// texto y enlace antes de marcarlas como verificadas.
const SEN = 'http://www.secretariasenado.gov.co/senado/basedoc/';
const s = (id, kind, title, reference, summary, topics, file) => ({ id, kind, title, reference, summary, topics, source_url: SEN + file });

const LIBRARY_INCLUSIVO = [
  s('CP-88', 'constitucion', 'Constitución Política, artículo 88 (acciones populares y de grupo)', 'Constitución Política, art. 88', 'La ley regula las acciones populares para proteger derechos e intereses colectivos y las acciones de grupo por daños a un número plural de personas.', 'comunitario', 'constitucion_politica_1991.html'),
  s('L472-1998', 'ley', 'Ley 472 de 1998 (acciones populares y de grupo)', 'Ley 472 de 1998', 'Desarrolla el artículo 88 de la Constitución: procedimiento de las acciones populares y de grupo para la defensa de derechos colectivos.', 'comunitario', 'ley_0472_1998.html'),
  s('L2166-2021', 'ley', 'Ley 2166 de 2021 (organismos de acción comunal)', 'Ley 2166 de 2021', 'Regula los organismos de acción comunal (juntas de acción comunal y sus asociaciones): constitución, órganos, afiliados y conflictos internos.', 'comunitario', 'ley_2166_2021.html'),
  s('L850-2003', 'ley', 'Ley 850 de 2003 (veedurías ciudadanas)', 'Ley 850 de 2003', 'Reglamenta las veedurías ciudadanas para la vigilancia de la gestión pública.', 'comunitario', 'ley_0850_2003.html'),
  s('L1757-2015', 'ley', 'Ley 1757 de 2015 (participación democrática)', 'Ley Estatutaria 1757 de 2015', 'Disposiciones sobre la promoción y protección del derecho a la participación democrática y los mecanismos de participación ciudadana.', 'comunitario', 'ley_1757_2015.html'),
  s('L1251-2008', 'ley', 'Ley 1251 de 2008 (protección de las personas adultas mayores)', 'Ley 1251 de 2008', 'Normas para la protección, promoción y defensa de los derechos de los adultos mayores.', 'adulto_mayor', 'ley_1251_2008.html'),
  s('L1996-2019', 'ley', 'Ley 1996 de 2019 (capacidad legal de personas con discapacidad)', 'Ley 1996 de 2019', 'Reconoce la capacidad legal plena de las personas mayores de edad con discapacidad y regula los apoyos para la toma de decisiones.', 'adulto_mayor,accesibilidad', 'ley_1996_2019.html'),
  s('L1618-2013', 'ley', 'Ley Estatutaria 1618 de 2013 (derechos de las personas con discapacidad)', 'Ley Estatutaria 1618 de 2013', 'Garantiza el ejercicio efectivo de los derechos de las personas con discapacidad, incluido el acceso a la información y las comunicaciones.', 'accesibilidad', 'ley_1618_2013.html'),
];

module.exports = { LIBRARY_INCLUSIVO };
