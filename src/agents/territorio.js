'use strict';
// COBERTURA NACIONAL — departamento, municipio y ruta local de atención.
// AGENTE 36 — ORIENTACIÓN CAMPESINA Y RURAL (rutas para zona rural).
// AGENTE 39 — ACOMPAÑAMIENTO EN TRÁMITES (pasos, requisitos y canales oficiales).
//
// Reglas: no se inventan direcciones, teléfonos locales ni enlaces. Las autoridades se
// nombran por su tipo ("Comisaría de Familia de <municipio>") y se indica cómo
// encontrarlas por canales oficiales. El municipio es texto libre escrito por el cliente.
const especialidades = require('./especialidades');

// 32 departamentos y Bogotá, Distrito Capital.
const DEPARTAMENTOS = ['Amazonas', 'Antioquia', 'Arauca', 'Atlántico', 'Bogotá, D. C.', 'Bolívar', 'Boyacá', 'Caldas', 'Caquetá', 'Casanare', 'Cauca', 'Cesar', 'Chocó',
  'Córdoba', 'Cundinamarca', 'Guainía', 'Guaviare', 'Huila', 'La Guajira', 'Magdalena', 'Meta', 'Nariño', 'Norte de Santander', 'Putumayo', 'Quindío', 'Risaralda',
  'San Andrés, Providencia y Santa Catalina', 'Santander', 'Sucre', 'Tolima', 'Valle del Cauca', 'Vaupés', 'Vichada'];

// Líneas nacionales gratuitas de amplio conocimiento. Se muestran con aviso de verificar.
const LINEAS = [
  { numero: '123', nombre: 'Línea única de emergencias', cuando: 'Peligro inmediato para la vida o la integridad.' },
  { numero: '155', nombre: 'Línea de orientación a mujeres víctimas de violencia', cuando: 'Violencia contra la mujer: orientación sobre derechos y rutas de atención.' },
  { numero: '141', nombre: 'Línea de protección a niños, niñas y adolescentes (ICBF)', cuando: 'Riesgo o vulneración de derechos de un niño, niña o adolescente.' },
];

// Qué hace cada autoridad local, en lenguaje claro. nivel: municipal | departamental | nacional.
const AUTORIDADES = {
  'Personería municipal': { nivel: 'municipal', que_hace: 'Orienta gratis sobre sus derechos, ayuda a redactar peticiones y vigila a las entidades del municipio.' },
  'Alcaldía municipal': { nivel: 'municipal', que_hace: 'Recibe peticiones y quejas sobre servicios y trámites del municipio.' },
  'Comisaría de Familia': { nivel: 'municipal', que_hace: 'Atiende violencia en la familia y dicta medidas de protección.' },
  'Inspección de Policía': { nivel: 'municipal', que_hace: 'Atiende conflictos de convivencia entre vecinos, perturbaciones a la posesión y querellas.' },
  'Juzgado municipal o promiscuo municipal': { nivel: 'municipal', que_hace: 'Recibe tutelas y demandas de menor cuantía.' },
  'Registraduría': { nivel: 'municipal', que_hace: 'Documentos de identidad y registro civil.' },
  'Notaría': { nivel: 'municipal', que_hace: 'Escrituras, declaraciones y trámites notariales (con costo según tarifas oficiales).' },
  'Inspección del Trabajo (Ministerio del Trabajo)': { nivel: 'departamental', que_hace: 'Atiende quejas laborales y puede citar al empleador.' },
  'Defensoría del Pueblo (regional)': { nivel: 'departamental', que_hace: 'Orienta en derechos humanos y puede acompañar casos de especial protección.' },
  'Oficina de Registro de Instrumentos Públicos': { nivel: 'departamental', que_hace: 'Certificados de tradición y registro de escrituras de inmuebles.' },
  'Secretaría de agricultura o desarrollo rural': { nivel: 'municipal', que_hace: 'Programas para productores y orientación sobre proyectos rurales.' },
  'Agencia Nacional de Tierras': { nivel: 'nacional', que_hace: 'Formalización de la propiedad rural y adjudicación de baldíos.' },
  'Unidad de Restitución de Tierras': { nivel: 'nacional', que_hace: 'Recibe solicitudes de restitución de tierras despojadas o abandonadas por el conflicto.' },
};

// Autoridades por especialidad (además de las que trae el tema de la especialidad).
const POR_ESPECIALIDAD = {
  familia: ['Comisaría de Familia', 'Personería municipal', 'Juzgado municipal o promiscuo municipal'],
  sucesiones: ['Notaría', 'Juzgado municipal o promiscuo municipal'],
  civil: ['Juzgado municipal o promiscuo municipal', 'Personería municipal'],
  inmobiliario: ['Inspección de Policía', 'Oficina de Registro de Instrumentos Públicos', 'Juzgado municipal o promiscuo municipal'],
  laboral: ['Inspección del Trabajo (Ministerio del Trabajo)', 'Personería municipal'],
  administrativo: ['Alcaldía municipal', 'Personería municipal'],
  empresarial: ['Personería municipal'],
  consumidor: ['Personería municipal', 'Alcaldía municipal'],
  rural: ['Personería municipal', 'Inspección de Policía', 'Agencia Nacional de Tierras', 'Secretaría de agricultura o desarrollo rural'],
  conciliacion: ['Personería municipal'],
  comunitario: ['Personería municipal', 'Alcaldía municipal', 'Defensoría del Pueblo (regional)'],
};

const RURAL_CONSEJOS = [
  'Si no tiene internet, la Personería municipal puede recibirle y ayudarle a escribir su petición; las peticiones también pueden presentarse de forma verbal.',
  'Antes de viajar al casco urbano, confirme por teléfono o con la Personería el horario de atención para no perder el viaje.',
  'Lleve su cédula original, copias de los documentos y pida siempre una constancia o número de radicado.',
  'Pregunte en la Alcaldía por jornadas móviles o brigadas que visitan las veredas.',
  'Si un trámite se hace en otra ciudad, pregunte si puede presentarse por correo certificado o por medios electrónicos.',
];

const cleanMunicipio = (m) => String(m || '').replace(/[<>{}[\]\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
const validDepartamento = (d) => (DEPARTAMENTOS.includes(d) ? d : null);

function localName(nombre, info, municipio, departamento) {
  if (info.nivel === 'municipal' && municipio) return nombre.replace(/ municipal$| \(.*\)$/, '').replace(/^Juzgado municipal o promiscuo$/, 'Juzgado municipal o promiscuo municipal') + ` de ${municipio}`;
  if (info.nivel === 'departamental' && departamento) return `${nombre} — ${departamento}`;
  return nombre;
}

/** Ruta local de atención para un caso. No inventa direcciones: indica cómo encontrarlas. */
function rutaLocal({ specialty, departamento, municipio, zona, topicAutoridades = [] }) {
  const dep = validDepartamento(departamento);
  const mun = cleanMunicipio(municipio);
  const rural = zona === 'rural' || specialty === 'rural';
  const names = [...new Set([...(POR_ESPECIALIDAD[specialty] || ['Personería municipal']), ...topicAutoridades.filter((a) => AUTORIDADES[a]),
    ...(rural ? ['Personería municipal', 'Inspección de Policía', 'Secretaría de agricultura o desarrollo rural'] : [])])];
  const autoridades = names.map((n) => ({ tipo: n, nombre: localName(n, AUTORIDADES[n], mun, dep), nivel: AUTORIDADES[n].nivel, que_hace: AUTORIDADES[n].que_hace }));
  const otras = topicAutoridades.filter((a) => !AUTORIDADES[a]); // autoridades del tema sin ficha local (p. ej. Colpensiones)
  return {
    ubicacion: dep ? { departamento: dep, municipio: mun || null, zona: rural ? 'rural' : (zona === 'urbana' ? 'urbana' : null) } : null,
    completa: Boolean(dep && mun),
    autoridades, otras_entidades: otras,
    lineas: LINEAS,
    rural: rural ? { consejos: RURAL_CONSEJOS, agente: 'Agente de Orientación Campesina y Rural (36)' } : null,
    como_encontrar: 'Busque la dirección y el horario en la página oficial de la entidad (dirección terminada en .gov.co) o pregunte en la Personería de su municipio. Esta plataforma no publica direcciones ni teléfonos locales que no haya verificado.',
    aviso: 'Las líneas nacionales y las competencias pueden cambiar; la abogada verifica la autoridad competente en su caso.',
    especialidad: specialty && especialidades.SPECIALTIES[specialty] ? especialidades.SPECIALTIES[specialty].label : null,
  };
}

module.exports = { DEPARTAMENTOS, LINEAS, AUTORIDADES, POR_ESPECIALIDAD, RURAL_CONSEJOS, rutaLocal, cleanMunicipio, validDepartamento };
