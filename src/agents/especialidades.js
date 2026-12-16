'use strict';
// AGENTES DE ESPECIALIDAD (15 a 24) — orientación y ruta por área del derecho.
//
// Función (diseño de la Fase 2): orientan al cliente y preparan insumos para la
// abogada. NO elaboran documentos (eso lo hacen los redactores 10 a 14) ni deciden
// estrategias (eso lo hace la abogada con apoyo del Estratega, agente 25).
//
// Reglas:
// - Solo citan fuentes de la biblioteca normativa, con su estado de verificación.
// - La orientación es general: siempre se marca como "orientación inicial, no es
//   asesoría profesional" hasta que una abogada la revise.
// - Conciliación (agente 24): por decisión del bufete (15-dic-2026) solo se ofrecen
//   acuerdos DIRECTOS entre las partes. El bufete no tiene centro de conciliación.
const db = require('../db');
const ai = require('../ai');
const { guard } = require('./citations');

const rx = (s) => new RegExp(s, 'i');

// Cada especialidad: patrones con peso, sub-rutas (temas) con pasos, autoridades,
// documentos, términos, fuentes (ids de la biblioteca), cuándo se necesita abogada,
// rutas para el Estratega y documentos del catálogo relacionados.
const SPECIALTIES = {
  familia: {
    num: 15, label: 'Familia', agent: 'Agente de Familia',
    patterns: [[rx('\\b(divorci|separaci[oó]n de (cuerpos|bienes)|c[oó]nyuge|espos[oa]|matrimonio)'), 3], [rx('(alimentos|cuota alimentaria|pensi[oó]n (alimentaria|de alimentos))'), 4],
      [rx('\\b(custodia|visitas|patria potestad|hij[oa]s?|menor(es)? de edad)\\b'), 2], [rx('uni[oó]n marital|compa[ñn]er[oa] permanente'), 4], [rx('violencia (intrafamiliar|dom[eé]stica)|me (golpea|maltrata)'), 5], [rx('comisar[ií]a de familia|icbf|defensor[ií]a de familia'), 3]],
    risk: 'medio',
    topics: [
      { key: 'violencia', label: 'Violencia intrafamiliar', match: rx('violencia|golpe|maltrat|amenaz'), urgent: true,
        pasos: ['Si hay peligro inmediato, llame a la Línea 155 (orientación a mujeres) o al 123 (emergencias).', 'Acuda a la Comisaría de Familia de su municipio para solicitar una medida de protección.', 'Guarde pruebas: mensajes, fotografías, valoraciones médicas y nombres de testigos.'],
        autoridades: ['Comisaría de Familia', 'Fiscalía General de la Nación (si hay delito)', 'Policía Nacional'], documentos: ['Documento de identidad', 'Pruebas de los hechos', 'Valoración médica si la hay'],
        terminos: ['La medida de protección puede pedirse de inmediato; no espere a reunir todos los documentos.'], fuentes: ['L294-1996', 'L1098-2006'],
        rutas: [{ nombre: 'Medida de protección ante Comisaría de Familia', ventajas: 'Rápida y sin abogado obligatorio', desventajas: 'No resuelve asuntos patrimoniales', tiempo: 'Días', costo: 'Bajo' }, { nombre: 'Denuncia penal', ventajas: 'Investigación y sanción penal', desventajas: 'Proceso largo', tiempo: 'Meses o años', costo: 'Bajo' }] },
      { key: 'alimentos', label: 'Cuota alimentaria', match: rx('alimento|cuota|manutenci[oó]n'),
        pasos: ['Reúna los gastos del menor o del beneficiario (educación, salud, vivienda, alimentación).', 'Intente un acuerdo directo con la otra persona y déjelo por escrito.', 'Si no hay acuerdo, acuda a la Comisaría de Familia o a la Defensoría de Familia del ICBF.', 'Si persiste el incumplimiento, una abogada evalúa la demanda de alimentos o la ejecución de la cuota ya fijada.'],
        autoridades: ['Comisaría de Familia', 'Defensoría de Familia (ICBF)', 'Juez de familia o promiscuo de familia'], documentos: ['Registro civil de nacimiento del menor', 'Soportes de gastos', 'Información de ingresos de quien debe los alimentos'],
        terminos: ['Las cuotas fijadas y no pagadas pueden cobrarse; el retardo puede llevar al registro en el REDAM.'], fuentes: ['CC-411', 'L1098-2006', 'L2097-2021'],
        rutas: [{ nombre: 'Acuerdo directo por escrito', ventajas: 'Rápido y sin costo', desventajas: 'Si no se formaliza, su cobro es más difícil', tiempo: 'Días', costo: 'Bajo' }, { nombre: 'Fijación ante Comisaría o ICBF', ventajas: 'Gratuito y con autoridad', desventajas: 'Depende de la agenda de la entidad', tiempo: 'Semanas', costo: 'Bajo' }, { nombre: 'Proceso judicial de alimentos', ventajas: 'Decisión obligatoria y ejecutable', desventajas: 'Más demorado', tiempo: 'Meses', costo: 'Medio' }] },
      { key: 'divorcio', label: 'Divorcio o separación', match: rx('divorci|separ'),
        pasos: ['Defina si hay acuerdo con su cónyuge sobre el divorcio, los hijos y los bienes.', 'Con acuerdo: puede hacerse ante notario mediante escritura pública, con apoderado.', 'Sin acuerdo: se requiere demanda ante juez de familia invocando una causal legal.', 'Liste los bienes y deudas de la sociedad conyugal.'],
        autoridades: ['Notaría (mutuo acuerdo)', 'Juez de familia'], documentos: ['Registro civil de matrimonio', 'Registros civiles de nacimiento de los hijos', 'Relación de bienes y deudas'],
        terminos: [], fuentes: ['CC-154', 'L962-2005-ART34'],
        rutas: [{ nombre: 'Divorcio notarial de mutuo acuerdo', ventajas: 'Rápido', desventajas: 'Requiere acuerdo total', tiempo: 'Semanas', costo: 'Medio' }, { nombre: 'Divorcio judicial contencioso', ventajas: 'Procede sin acuerdo', desventajas: 'Más largo y costoso; requiere causal', tiempo: 'Meses', costo: 'Alto' }] },
      { key: 'union', label: 'Unión marital de hecho', match: rx('uni[oó]n marital|compa[ñn]er'),
        pasos: ['Reúna pruebas de la convivencia (fechas, testigos, documentos).', 'Si ambos están de acuerdo, la unión puede declararse ante notario.', 'Si la relación terminó, consulte pronto: la acción para disolver y liquidar la sociedad patrimonial tiene un plazo de prescripción.'],
        autoridades: ['Notaría', 'Juez de familia'], documentos: ['Documentos de identidad', 'Pruebas de convivencia', 'Relación de bienes adquiridos durante la unión'],
        terminos: ['Existe un plazo de prescripción para pedir la disolución y liquidación de la sociedad patrimonial: la abogada debe calcularlo con la fecha de separación.'], fuentes: ['L54-1990', 'L979-2005'],
        rutas: [{ nombre: 'Declaración ante notario', ventajas: 'Rápida', desventajas: 'Requiere acuerdo', tiempo: 'Días', costo: 'Bajo' }, { nombre: 'Proceso judicial de declaración', ventajas: 'Procede sin acuerdo', desventajas: 'Más largo', tiempo: 'Meses', costo: 'Alto' }] },
      { key: 'custodia', label: 'Custodia y visitas', match: rx('custodia|visita|cuidado personal'),
        pasos: ['Priorice el interés superior del menor: registre cómo se organiza hoy su cuidado.', 'Intente un acuerdo directo de custodia y visitas por escrito.', 'Si no hay acuerdo, acuda a la Comisaría de Familia o al ICBF.'],
        autoridades: ['Comisaría de Familia', 'Defensoría de Familia (ICBF)', 'Juez de familia'], documentos: ['Registro civil de nacimiento del menor', 'Pruebas de la situación actual del menor'],
        terminos: [], fuentes: ['L1098-2006'], rutas: [] },
    ],
    cuando_abogada: ['Hay violencia, riesgo para un menor o amenazas.', 'Hay bienes importantes que repartir.', 'La otra parte tiene abogado o ya hay un proceso en curso.'],
    catalogo: ['derecho-de-peticion', 'documentos-civiles'],
  },

  sucesiones: {
    num: 16, label: 'Sucesiones y herencias', agent: 'Agente de Sucesiones',
    patterns: [[rx('\\b(herencia|heredero|sucesi[oó]n|testamento|difunt|falleci[oó]|muri[oó]|causante)'), 5], [rx('bienes de mi (padre|madre|abuel)'), 3]],
    risk: 'alto',
    topics: [
      { key: 'sucesion', label: 'Trámite de sucesión', match: rx('.'),
        pasos: ['Identifique a todos los herederos y si existe testamento.', 'Haga un inventario de bienes y deudas de la persona fallecida.', 'Si todos los herederos son capaces y están de acuerdo, la sucesión puede tramitarse ante notario.', 'Si hay desacuerdo o herederos menores sin representación adecuada, se requiere proceso judicial.'],
        autoridades: ['Notaría (de común acuerdo)', 'Juez civil o de familia según el caso', 'Oficina de Registro de Instrumentos Públicos'],
        documentos: ['Registro civil de defunción', 'Registros civiles que prueben el parentesco', 'Certificados de tradición y libertad de los inmuebles', 'Testamento, si existe', 'Relación de deudas'],
        terminos: ['Los herederos responden por las deudas del causante dentro de los límites legales: consulte antes de aceptar la herencia.'], fuentes: ['CC', 'CC-1045', 'D902-1988', 'L1564-2012'],
        rutas: [{ nombre: 'Sucesión notarial', ventajas: 'Más rápida', desventajas: 'Exige acuerdo de todos y apoderado', tiempo: 'Semanas o meses', costo: 'Medio' }, { nombre: 'Sucesión judicial', ventajas: 'Procede con desacuerdo', desventajas: 'Más larga y costosa', tiempo: 'Meses o años', costo: 'Alto' }] },
    ],
    cuando_abogada: ['Siempre: la sucesión requiere apoderado, tanto en notaría como en juzgado.'],
    catalogo: ['minutas-notariales', 'documentos-civiles'],
  },

  civil: {
    num: 17, label: 'Civil y obligaciones', agent: 'Agente Civil y de Obligaciones',
    patterns: [[rx('\\b(me deben|deuda|pr[eé]stamo|no me (ha )?pagad|cobrar)'), 4], [rx('(letra de cambio|pagar[eé]|cheque)'), 4], [rx('(incumpli[oó]|incumplimiento) (del|de un) contrato'), 4], [rx('(da[ñn]os|perjuicios|indemnizaci[oó]n|accidente)'), 2]],
    risk: 'medio',
    topics: [
      { key: 'cobro', label: 'Cobro de una deuda', match: rx('deb|deuda|pr[eé]stamo|pag|letra|pagar[eé]|cheque|cobr'),
        pasos: ['Reúna el documento que prueba la deuda (letra, pagaré, contrato, mensajes).', 'Envíe un requerimiento escrito de pago con plazo.', 'Intente un acuerdo de pago directo y déjelo por escrito.', 'Si el documento es un título ejecutivo, la abogada evalúa un proceso ejecutivo.'],
        autoridades: ['Juez civil municipal (según la cuantía)'], documentos: ['Título o prueba de la deuda', 'Comunicaciones con el deudor', 'Datos de ubicación del deudor'],
        terminos: ['Las acciones prescriben: la acción ejecutiva civil y la acción cambiaria tienen plazos distintos que la abogada debe verificar.'], fuentes: ['CGP-422', 'CC-2536', 'CCO-789'],
        rutas: [{ nombre: 'Requerimiento y acuerdo de pago', ventajas: 'Rápido y económico', desventajas: 'No obliga al deudor', tiempo: 'Días', costo: 'Bajo' }, { nombre: 'Proceso ejecutivo', ventajas: 'Permite embargos', desventajas: 'Requiere título ejecutivo y abogado según cuantía', tiempo: 'Meses', costo: 'Medio' }] },
      { key: 'incumplimiento', label: 'Incumplimiento de contrato', match: rx('contrato|incumpl'),
        pasos: ['Lea el contrato e identifique la obligación incumplida y las cláusulas de penalidad.', 'Requiera por escrito el cumplimiento.', 'Proponga un acuerdo directo de solución.', 'Si no hay solución, la abogada evalúa pedir el cumplimiento o la resolución con perjuicios.'],
        autoridades: ['Juez civil'], documentos: ['Contrato', 'Pruebas del incumplimiento', 'Comunicaciones'], terminos: [], fuentes: ['CC-1546', 'CC-1602'], rutas: [] },
      { key: 'danos', label: 'Daños y perjuicios', match: rx('da[ñn]o|perjuicio|accidente'),
        pasos: ['Documente el daño (fotos, facturas, dictámenes).', 'Identifique al responsable y si hay seguro.', 'Presente una reclamación directa.'],
        autoridades: ['Aseguradora', 'Juez civil'], documentos: ['Pruebas del daño', 'Cotizaciones o facturas', 'Datos del responsable'], terminos: [], fuentes: ['CC-2341'], rutas: [] },
    ],
    cuando_abogada: ['El valor reclamado es alto.', 'Necesita embargos o un proceso judicial.'],
    catalogo: ['reclamaciones', 'documentos-civiles', 'revision-contratos'],
  },

  inmobiliario: {
    num: 18, label: 'Inmobiliario y propiedad', agent: 'Agente Inmobiliario',
    patterns: [[rx('\\b(arriend|arrendamiento|arrendatari|arrendador|inquilin|canon)'), 4], [rx('(compraventa|comprar|vender) (una |un |la |el )?(casa|apartamento|lote|inmueble|finca)'), 4], [rx('(escritura|certificado de tradici[oó]n|matr[ií]cula inmobiliaria|estudio de t[ií]tulos)'), 4], [rx('propiedad horizontal|administraci[oó]n del (edificio|conjunto)|cuota de administraci[oó]n'), 4]],
    risk: 'medio',
    topics: [
      { key: 'arriendo', label: 'Arrendamiento de vivienda', match: rx('arriend|inquilin|canon|arrendat'),
        pasos: ['Revise el contrato de arrendamiento: duración, canon, reajuste y preaviso.', 'Comunique por escrito cualquier incumplimiento o la intención de terminar.', 'Intente un acuerdo directo sobre pagos atrasados o entrega del inmueble.', 'Si no hay acuerdo, la abogada evalúa la restitución del inmueble o el cobro.'],
        autoridades: ['Juez civil municipal'], documentos: ['Contrato de arrendamiento', 'Recibos de pago', 'Comunicaciones'], terminos: ['La terminación del contrato exige preavisos y requisitos legales que la abogada debe revisar.'], fuentes: ['L820-2003'],
        rutas: [{ nombre: 'Acuerdo directo de entrega o pago', ventajas: 'Rápido', desventajas: 'Depende de la voluntad de la otra parte', tiempo: 'Días', costo: 'Bajo' }, { nombre: 'Proceso de restitución', ventajas: 'Orden judicial de entrega', desventajas: 'Toma tiempo', tiempo: 'Meses', costo: 'Medio' }] },
      { key: 'compraventa', label: 'Compra o venta de inmueble', match: rx('compr|vend|escritura|tradici[oó]n|t[ií]tulo'),
        pasos: ['Pida el certificado de tradición y libertad reciente del inmueble.', 'Haga un estudio de títulos para revisar propietarios anteriores, gravámenes, embargos y limitaciones.', 'Firme promesa de compraventa por escrito con los requisitos legales.', 'Otorgue la escritura pública en notaría y regístrela en la Oficina de Registro.'],
        autoridades: ['Notaría', 'Oficina de Registro de Instrumentos Públicos'], documentos: ['Certificado de tradición y libertad', 'Escrituras anteriores', 'Paz y salvos de impuesto predial y administración'],
        terminos: [], fuentes: ['L1579-2012', 'CC-1611', 'D960-1970'],
        rutas: [{ nombre: 'Compraventa con estudio de títulos previo', ventajas: 'Reduce riesgos de fraude o embargos', desventajas: 'Costo adicional', tiempo: 'Semanas', costo: 'Medio' }] },
      { key: 'ph', label: 'Propiedad horizontal', match: rx('propiedad horizontal|administraci[oó]n|conjunto|edificio|asamblea'),
        pasos: ['Revise el reglamento de propiedad horizontal.', 'Presente su solicitud o queja por escrito a la administración o al consejo.', 'Para conflictos de convivencia, use el comité de convivencia.'],
        autoridades: ['Administración y consejo de administración', 'Comité de convivencia', 'Inspección de policía'], documentos: ['Reglamento', 'Actas', 'Comunicaciones'], terminos: [], fuentes: ['L675-2001'], rutas: [] },
    ],
    cuando_abogada: ['Va a comprar o vender un inmueble.', 'Necesita restitución judicial.'],
    catalogo: ['revision-contratos', 'elaboracion-contratos', 'minutas-notariales'],
  },

  laboral: {
    num: 19, label: 'Laboral y seguridad social', agent: 'Agente Laboral y de Seguridad Social',
    patterns: [[rx('\\b(despid|liquidaci[oó]n|empleador|patr[oó]n|jefe|salario|sueldo|prestaciones|cesant[ií]as|prima|vacaciones)'), 4], [rx('acoso laboral'), 5], [rx('\\b(pensi[oó]n|colpensiones|semanas cotizadas|fondo de pensiones)'), 5], [rx('\\b(incapacidad|arl|accidente de trabajo|enfermedad laboral)'), 4], [rx('contrato de trabajo|trabajador'), 3]],
    risk: 'medio',
    topics: [
      { key: 'despido', label: 'Despido y liquidación', match: rx('despid|liquid|terminaron|cesant|prima|vacacion'),
        pasos: ['Pida por escrito la carta de terminación y la liquidación.', 'Revise si se invocó una justa causa y si le pagaron cesantías, intereses, prima, vacaciones e indemnización si corresponde.', 'Use la calculadora de esta plataforma para una estimación inicial.', 'Presente una reclamación escrita al empleador; si no hay solución, puede pedir una audiencia ante el inspector del trabajo.'],
        autoridades: ['Empleador', 'Inspección del Trabajo (Ministerio del Trabajo)', 'Juez laboral'], documentos: ['Contrato de trabajo', 'Carta de despido', 'Desprendibles de pago', 'Liquidación recibida'],
        terminos: ['Las acciones laborales prescriben en tres años desde que el derecho se hizo exigible.'], fuentes: ['CST-62', 'CST-64', 'CST-249', 'CST-306', 'CST-186', 'L52-1975', 'CST-488'],
        rutas: [{ nombre: 'Reclamación directa al empleador', ventajas: 'Rápida', desventajas: 'No es obligatoria para el empleador', tiempo: 'Días', costo: 'Bajo' }, { nombre: 'Audiencia ante inspector del trabajo', ventajas: 'Gratuita, con autoridad', desventajas: 'El inspector no declara derechos', tiempo: 'Semanas', costo: 'Bajo' }, { nombre: 'Demanda laboral', ventajas: 'Decisión obligatoria', desventajas: 'Larga', tiempo: 'Meses o años', costo: 'Medio' }] },
      { key: 'acoso', label: 'Acoso laboral', match: rx('acoso|maltrato|humill'),
        pasos: ['Registre fechas, hechos, testigos y mensajes.', 'Presente la queja ante el comité de convivencia laboral de la empresa.', 'Si no se soluciona, acuda al inspector del trabajo.'],
        autoridades: ['Comité de convivencia laboral', 'Inspección del Trabajo'], documentos: ['Relato con fechas', 'Pruebas'], terminos: [], fuentes: ['L1010-2006'], rutas: [] },
      { key: 'pension', label: 'Pensión', match: rx('pensi[oó]n|semanas|colpensiones|vejez|invalidez|sobreviv'),
        pasos: ['Solicite su historia laboral actualizada a su administradora de pensiones.', 'Verifique edad y semanas cotizadas frente a los requisitos de su régimen.', 'Presente la solicitud de pensión por escrito ante la administradora.', 'Si la niegan, la abogada evalúa recursos o demanda.'],
        autoridades: ['Colpensiones o fondo privado', 'Juez laboral'], documentos: ['Documento de identidad', 'Historia laboral', 'Certificados laborales'],
        terminos: ['Contra entidades públicas suele exigirse reclamación administrativa previa antes de demandar.'], fuentes: ['L100-1993', 'L797-2003'], rutas: [] },
      { key: 'incapacidad', label: 'Incapacidades y riesgos laborales', match: rx('incapacidad|arl|accidente|enfermedad'),
        pasos: ['Reúna las incapacidades y la historia clínica.', 'Identifique si el origen es común (EPS) o laboral (ARL).', 'Reclame por escrito el pago a la entidad que corresponda.'],
        autoridades: ['EPS', 'ARL', 'Junta de calificación de invalidez'], documentos: ['Incapacidades', 'Historia clínica', 'Reporte del accidente'], terminos: [], fuentes: ['L100-1993', 'L776-2002'], rutas: [] },
    ],
    cuando_abogada: ['Hay estabilidad laboral reforzada (embarazo, discapacidad, fuero).', 'Va a demandar o la cuantía es alta.'],
    catalogo: ['derecho-de-peticion', 'reclamaciones', 'accion-de-tutela'],
    calculadora: true,
  },

  administrativo: {
    num: 20, label: 'Administrativo', agent: 'Agente de Derecho Administrativo',
    patterns: [[rx('(acto administrativo|resoluci[oó]n|alcald[ií]a|gobernaci[oó]n|ministerio|secretar[ií]a de|entidad p[uú]blica)'), 3], [rx('\\b(multa|comparendo|fotomulta|tr[aá]nsito|sanci[oó]n)'), 4], [rx('(silencio administrativo|recurso de (reposici[oó]n|apelaci[oó]n))'), 4], [rx('licencia (de construcci[oó]n|de funcionamiento)'), 3]],
    risk: 'medio',
    topics: [
      { key: 'comparendo', label: 'Comparendos y multas', match: rx('comparendo|multa|fotomulta|tr[aá]nsito|polic[ií]a'),
        pasos: ['Revise la fecha de notificación del comparendo o de la decisión.', 'Si no está de acuerdo, solicite audiencia o presente descargos dentro del plazo indicado.', 'Contra la decisión final proceden los recursos que la norma permita.'],
        autoridades: ['Organismo de tránsito', 'Inspección de policía'], documentos: ['Comparendo o decisión', 'Pruebas'], terminos: ['Los plazos para impugnar comparendos son cortos: actúe de inmediato.'], fuentes: ['L769-2002', 'L1801-2016', 'L1437-2011-ART74'], rutas: [] },
      { key: 'acto', label: 'Decisión de una entidad pública', match: rx('.'),
        pasos: ['Identifique la decisión, su fecha de notificación y la entidad.', 'Evalúe los recursos administrativos (reposición y apelación) dentro de los diez días siguientes a la notificación.', 'Si ya agotó los recursos, la abogada evalúa el medio de control judicial antes de que caduque.'],
        autoridades: ['Entidad que expidió la decisión', 'Superior jerárquico', 'Juez administrativo'], documentos: ['Decisión y constancia de notificación', 'Pruebas'],
        terminos: ['Recursos: diez días desde la notificación.', 'Demanda de nulidad y restablecimiento: por regla general, cuatro meses.'], fuentes: ['L1437-2011-ART74', 'L1437-2011-ART76', 'L1437-2011-ART138', 'L1437-2011-ART164'],
        rutas: [{ nombre: 'Recursos administrativos', ventajas: 'Sin abogado obligatorio, económicos', desventajas: 'Los decide la misma entidad o su superior', tiempo: 'Semanas', costo: 'Bajo' }, { nombre: 'Demanda de nulidad y restablecimiento', ventajas: 'Decisión de un juez', desventajas: 'Requiere abogado y agotar requisitos', tiempo: 'Años', costo: 'Alto' }, { nombre: 'Tutela', ventajas: 'Rápida', desventajas: 'Solo si no hay otro medio eficaz o hay perjuicio irremediable', tiempo: 'Días', costo: 'Bajo' }] },
    ],
    cuando_abogada: ['La decisión ya está en firme o hay que demandar.', 'Hay sanciones de alto valor.'],
    catalogo: ['recurso-reposicion', 'recurso-apelacion', 'derecho-de-peticion', 'solicitudes-administrativas'],
  },

  empresarial: {
    num: 21, label: 'Empresarial y societario', agent: 'Agente Empresarial y Societario',
    patterns: [[rx('\\b(s\\.?a\\.?s\\b|sociedad|socios?|accionista|empresa|emprendimiento|negocio)'), 3], [rx('(c[aá]mara de comercio|registro mercantil|rut|constituir una)'), 4], [rx('(protecci[oó]n de datos de (mis|los) clientes|pol[ií]tica de datos)'), 3]],
    risk: 'medio',
    topics: [
      { key: 'constitucion', label: 'Crear o formalizar una empresa', match: rx('constitu|crear|formaliz|registr|s\\.?a\\.?s'),
        pasos: ['Defina socios, aportes, objeto y administración.', 'Redacte los estatutos (la S.A.S. puede constituirse por documento privado).', 'Inscríbase en el registro mercantil de la Cámara de Comercio y obtenga el RUT.'],
        autoridades: ['Cámara de Comercio', 'DIAN'], documentos: ['Documentos de identidad de los socios', 'Estatutos'], terminos: [], fuentes: ['L1258-2008', 'CCO'], rutas: [] },
      { key: 'preventivo', label: 'Cumplimiento preventivo', match: rx('.'),
        pasos: ['Revise los contratos con clientes, proveedores y trabajadores.', 'Adopte una política de tratamiento de datos personales.', 'Lleve las actas y libros que exige la ley a su tipo de sociedad.'],
        autoridades: ['Superintendencia de Sociedades', 'Superintendencia de Industria y Comercio'], documentos: ['Estatutos', 'Contratos vigentes'], terminos: [], fuentes: ['CCO', 'L1581-2012'], rutas: [] },
    ],
    cuando_abogada: ['Conflictos entre socios.', 'Operaciones de compra, venta o fusión de empresas.'],
    catalogo: ['documentos-comerciales', 'elaboracion-contratos', 'revision-contratos'],
  },

  consumidor: {
    num: 22, label: 'Protección al consumidor', agent: 'Agente de Protección al Consumidor',
    patterns: [[rx('\\b(garant[ií]a|producto defectuoso|no funciona|me vendieron|compr[eé] (un|una))'), 4], [rx('(retracto|devoluci[oó]n del dinero|reembolso)'), 4], [rx('\\b(servicios? p[uú]blicos?|factura de (luz|agua|gas)|empresa de (energ[ií]a|acueducto))'), 4], [rx('\\b(banco|tarjeta de cr[eé]dito|cobro indebido|cr[eé]dito)\\b'), 3], [rx('\\b(operador|plan de (celular|internet)|telefon[ií]a)'), 3]],
    risk: 'bajo',
    topics: [
      { key: 'servicios_publicos', label: 'Servicios públicos domiciliarios', match: rx('servicio|factura|luz|agua|gas|energ|acueducto'),
        pasos: ['Presente reclamación escrita a la empresa de servicios públicos y guarde el número de radicado.', 'Si la respuesta es negativa, interponga los recursos de reposición y en subsidio apelación.', 'La apelación la resuelve la Superintendencia de Servicios Públicos Domiciliarios.'],
        autoridades: ['Empresa prestadora', 'Superintendencia de Servicios Públicos Domiciliarios'], documentos: ['Facturas', 'Radicado de la reclamación'], terminos: ['La empresa debe responder dentro del plazo legal; si no lo hace, puede operar el silencio administrativo positivo, que la abogada debe verificar.'], fuentes: ['L142-1994'], rutas: [] },
      { key: 'financiero', label: 'Productos financieros', match: rx('banco|tarjeta|cr[eé]dito|financ'),
        pasos: ['Presente reclamación escrita a la entidad financiera.', 'Si no responde o no está de acuerdo, acuda al Defensor del Consumidor Financiero de la entidad.', 'También puede presentar queja ante la Superintendencia Financiera.'],
        autoridades: ['Entidad financiera', 'Defensor del Consumidor Financiero', 'Superintendencia Financiera'], documentos: ['Extractos', 'Contrato', 'Comunicaciones'], terminos: [], fuentes: ['L1328-2009'], rutas: [] },
      { key: 'garantia', label: 'Garantía y retracto', match: rx('.'),
        pasos: ['Presente reclamación directa al vendedor o productor, por escrito, pidiendo reparación, cambio o devolución del dinero.', 'Si compró a distancia o por internet, revise si aplica el derecho de retracto.', 'Si no le responden o la respuesta es negativa, puede presentar demanda de protección al consumidor ante la Superintendencia de Industria y Comercio.'],
        autoridades: ['Proveedor o productor', 'Superintendencia de Industria y Comercio'], documentos: ['Factura', 'Pruebas del defecto', 'Reclamación directa y respuesta'],
        terminos: ['Retracto: cinco días hábiles en los casos previstos por la ley.'], fuentes: ['L1480-2011', 'L1480-2011-ART7', 'L1480-2011-ART47', 'L1480-2011-ART58'],
        rutas: [{ nombre: 'Reclamación directa', ventajas: 'Rápida y obligatoria antes de demandar por garantía', desventajas: 'Depende del proveedor', tiempo: 'Días', costo: 'Bajo' }, { nombre: 'Acción de protección al consumidor ante la SIC', ventajas: 'Sin abogado en muchos casos', desventajas: 'Toma meses', tiempo: 'Meses', costo: 'Bajo' }] },
    ],
    cuando_abogada: ['El valor es alto o hay daños adicionales.'],
    catalogo: ['reclamaciones', 'derecho-de-peticion'],
  },

  rural: {
    num: 23, label: 'Rural y tierras', agent: 'Agente Rural y de Tierras',
    patterns: [[rx('\\b(finca|parcela|bald[ií]o|tierras?)\\b'), 4], [rx('\\b(vereda|predio rural|campesin|corregimiento)'), 3], [rx('(restituci[oó]n de tierras|desplazad|despojo)'), 5], [rx('(servidumbre|lindero|posesi[oó]n de (un|una|el|la) (lote|finca|predio))'), 4], [rx('agencia nacional de tierras|formalizaci[oó]n'), 4]],
    risk: 'alto',
    topics: [
      { key: 'restitucion', label: 'Restitución de tierras (víctimas)', match: rx('restituci|desplaz|despoj|conflicto'), urgent: true,
        pasos: ['Si fue despojado o tuvo que abandonar su predio por el conflicto armado, puede solicitar la inscripción en el registro de tierras despojadas.', 'Reúna toda prueba de su relación con el predio.'],
        autoridades: ['Unidad de Restitución de Tierras', 'Personería municipal', 'Defensoría del Pueblo'], documentos: ['Documento de identidad', 'Pruebas de propiedad, posesión u ocupación', 'Declaración de los hechos'], terminos: [], fuentes: ['L1448-2011'], rutas: [] },
      { key: 'formalizacion', label: 'Formalizar la propiedad rural', match: rx('.'),
        pasos: ['Establezca si usted es propietario, poseedor u ocupante, y si el predio puede ser baldío.', 'Pida el certificado de tradición y libertad, si existe matrícula.', 'Consulte los programas de formalización de la Agencia Nacional de Tierras.'],
        autoridades: ['Agencia Nacional de Tierras', 'Oficina de Registro de Instrumentos Públicos', 'Juez civil'], documentos: ['Documentos de compra o promesa', 'Recibos de impuesto predial', 'Pruebas de posesión (mejoras, testigos)'],
        terminos: [], fuentes: ['L160-1994', 'DL902-2017', 'L1579-2012'], rutas: [] },
    ],
    cuando_abogada: ['Siempre: los asuntos de tierras requieren estudio de títulos y de la naturaleza del predio.'],
    catalogo: ['derecho-de-peticion', 'solicitudes-administrativas'],
  },

  conciliacion: {
    num: 24, label: 'Conciliación y negociación (acuerdos directos)', agent: 'Agente de Negociación y Acuerdos Directos',
    patterns: [[rx('(conciliar|conciliaci[oó]n|llegar a un acuerdo|negociar|arreglo directo|transacci[oó]n)'), 5]],
    risk: 'medio',
    topics: [
      { key: 'acuerdo', label: 'Acuerdo directo entre las partes', match: rx('.'),
        pasos: ['Defina qué quiere lograr y qué estaría dispuesto a ceder.', 'Use el Centro de diálogo y acuerdos de la plataforma para invitar a la otra parte a una reunión facilitada.', 'Si llegan a un acuerdo, una abogada revisa el acuerdo privado o contrato de transacción antes de firmarlo.'],
        autoridades: ['Las propias partes'], documentos: ['Relato del conflicto', 'Propuesta de solución', 'Datos de contacto de la otra parte'],
        terminos: ['Un acuerdo privado o contrato de transacción no es un acta de conciliación: no tiene los mismos efectos ni sirve como requisito previo para demandar cuando la ley exige conciliación.'],
        fuentes: ['CC-2469', 'L2220-2022'],
        rutas: [{ nombre: 'Acuerdo directo o contrato de transacción', ventajas: 'Rápido, económico y confidencial', desventajas: 'No es acta de conciliación; si se incumple, puede requerir proceso judicial', tiempo: 'Días o semanas', costo: 'Bajo' }] },
    ],
    cuando_abogada: ['Antes de firmar cualquier acuerdo.', 'Si la ley exige conciliación como requisito para demandar: el bufete no es centro de conciliación y el cliente debe acudir a uno autorizado.'],
    catalogo: ['documentos-civiles'],
    nota: 'Mi Consultor Jurídico no es un centro de conciliación autorizado. Por decisión del bufete, aquí solo se facilitan acuerdos directos entre las partes.',
  },

  // Fase de acceso inclusivo — agente 40.
  comunitario: {
    num: 40, label: 'Orientación comunitaria', agent: 'Agente de Orientación Comunitaria',
    patterns: [[rx('junta de acci[oó]n comunal|\\bjac\\b|acci[oó]n comunal'), 5], [rx('(asociaci[oó]n|organizaci[oó]n) (de vecinos|comunitaria|campesina)|veedur[ií]a'), 4],
      [rx('(derechos? colectivos?|acci[oó]n popular|espacio p[uú]blico|medio ambiente|contaminaci[oó]n)'), 4], [rx('\\b(la comunidad|los vecinos|el barrio|la vereda) (no tiene|sin|necesita|reclama)'), 3]],
    risk: 'medio',
    topics: [
      { key: 'colectivos', label: 'Derechos colectivos (ambiente, espacio público, servicios)', match: rx('colectiv|popular|ambient|contamina|espacio p[uú]blico|r[ií]o|basur'),
        pasos: ['Documente el problema que afecta a la comunidad: fotos, fechas, personas afectadas.', 'Presente un derecho de petición a la entidad responsable pidiendo que actúe; esto suele ser un paso previo.', 'Si la entidad no actúa, la abogada puede valorar una acción popular para proteger el derecho colectivo.'],
        autoridades: ['Alcaldía municipal', 'Personería municipal', 'Defensoría del Pueblo', 'Juez administrativo'], documentos: ['Pruebas del problema', 'Peticiones presentadas y respuestas', 'Lista de personas afectadas (opcional)'],
        terminos: ['Antes de una acción popular normalmente debe pedirse a la autoridad que adopte las medidas (requerimiento previo); la abogada verifica las excepciones.'], fuentes: ['CP-88', 'L472-1998'],
        rutas: [{ nombre: 'Petición colectiva a la entidad', ventajas: 'Sin abogado y deja prueba', desventajas: 'Solo obliga a responder', tiempo: 'Semanas', costo: 'Bajo' },
          { nombre: 'Acción popular', ventajas: 'Protege el derecho de toda la comunidad', desventajas: 'Proceso judicial más largo', tiempo: 'Meses o años', costo: 'Medio' }] },
      { key: 'jac', label: 'Juntas de acción comunal y organizaciones', match: rx('junta|comunal|jac|asociaci|organizaci|estatuto|afiliad'),
        pasos: ['Revise los estatutos de la organización y las actas de las reuniones.', 'Los conflictos internos de las juntas tienen instancias propias de conciliación y resolución dentro de la organización comunal.', 'La entidad que inspecciona a la junta (según el municipio) puede orientar sobre registro y elecciones.'],
        autoridades: ['Comisión de convivencia y conciliación de la junta', 'Asociación o federación comunal', 'Secretaría o entidad municipal que inspecciona a las juntas'], documentos: ['Estatutos', 'Actas', 'Lista de afiliados'],
        terminos: [], fuentes: ['L2166-2021'], rutas: [] },
      { key: 'veeduria', label: 'Veedurías y participación ciudadana', match: rx('.'),
        pasos: ['Para vigilar una obra o un recurso público, la comunidad puede organizar una veeduría ciudadana.', 'Se inscribe ante la personería municipal o la cámara de comercio, según el caso.', 'La veeduría puede pedir información a las entidades mediante derechos de petición.'],
        autoridades: ['Personería municipal', 'Cámara de comercio', 'Contraloría', 'Procuraduría'], documentos: ['Acta de constitución', 'Lista de integrantes', 'Objeto de vigilancia'],
        terminos: [], fuentes: ['L850-2003', 'L1757-2015'], rutas: [] },
    ],
    cuando_abogada: ['Antes de presentar una acción popular o de grupo.', 'Si el conflicto de la organización involucra dinero o bienes.'],
    catalogo: ['derecho-de-peticion', 'solicitudes-administrativas'],
  },
};

// Áreas de la recepción (servicios) que orientan la especialidad cuando el texto no basta.
const AREA_TO_SPECIALTY = { laboral: 'laboral', seguridad_social: 'laboral', familia: 'familia', inmobiliario: 'inmobiliario', comercial: 'empresarial',
  empresarial: 'empresarial', administrativo: 'administrativo', civil: 'civil', conciliacion: 'conciliacion', contratos: 'civil' };

/**
 * Clasifica el relato en una especialidad. Devuelve la mejor, las alternativas y si
 * hay ambigüedad (dos especialidades con puntaje cercano): en ese caso el Director
 * no elige solo, registra la discrepancia y la eleva a la abogada.
 */
function classify(text, area = null) {
  const t = String(text || '');
  const scores = Object.entries(SPECIALTIES).map(([key, s]) => [key, s.patterns.reduce((n, [re, w]) => n + (re.test(t) ? w : 0), 0)])
    .filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (!scores.length) {
    const fb = AREA_TO_SPECIALTY[area];
    return fb ? { specialty: fb, confidence: 'baja', score: 0, alternatives: [], ambiguous: false, basis: 'area' } : { specialty: null, confidence: 'ninguna', score: 0, alternatives: [], ambiguous: false, basis: 'sin_coincidencias' };
  }
  const [best, second] = scores;
  const ambiguous = Boolean(second && second[1] >= best[1] * 0.8);
  return {
    specialty: best[0], score: best[1], basis: 'texto',
    confidence: ambiguous ? 'baja' : best[1] >= 5 ? 'alta' : 'media',
    alternatives: scores.slice(1, 3).map(([k, n]) => ({ specialty: k, label: SPECIALTIES[k].label, score: n })),
    ambiguous,
  };
}

function topicFor(spec, text) {
  const s = SPECIALTIES[spec];
  return s.topics.find((tp) => tp.match.test(String(text || ''))) || s.topics[s.topics.length - 1];
}

const STATUS_NOTE = { verificada: 'verificada por una abogada', pendiente_verificacion: 'pendiente de verificación por una abogada', derogada: 'derogada: no se cita' };

function sources(ids) {
  if (!ids.length) return [];
  const rows = db.get().prepare(`SELECT id, reference, summary, status, source_url FROM legal_library WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId[id]).filter((r) => r && r.status !== 'derogada')
    .map((r) => ({ id: r.id, referencia: r.reference, resumen: r.summary, estado: r.status, nota: STATUS_NOTE[r.status], fuente_oficial: r.source_url }));
}

/**
 * Orientación inicial de la especialidad (plantilla). Si la IA está activa, puede
 * redactar una explicación personalizada, pero con la misma lista cerrada de fuentes
 * y pasando por el guardián de citas.
 */
async function guidance({ specialty, text }) {
  const s = SPECIALTIES[specialty];
  if (!s) return null;
  const tp = topicFor(specialty, text);
  const fuentes = sources(tp.fuentes);
  const out = {
    especialidad: specialty, especialidad_label: s.label, agente: s.agent, numero_agente: s.num,
    tema: tp.key, tema_label: tp.label, urgente: Boolean(tp.urgent),
    pasos: tp.pasos, autoridades: tp.autoridades, documentos: tp.documentos, terminos: tp.terminos,
    fuentes, cuando_abogada: s.cuando_abogada, documentos_catalogo: s.catalogo, calculadora: Boolean(s.calculadora),
    nota: s.nota || null, explicacion: null, generator: 'plantilla',
    advertencias: [
      'Esta es una orientación inicial generada por inteligencia artificial. No es asesoría profesional ni ha sido revisada por una abogada.',
      'No garantiza un resultado. Los plazos y requisitos deben confirmarse para su caso concreto.',
      fuentes.some((f) => f.estado === 'pendiente_verificacion') ? 'Algunas normas citadas siguen pendientes de verificación por una abogada del bufete.' : null,
    ].filter(Boolean),
  };
  if (ai.aiEnabled() && text) {
    try {
      const r = await ai.askJSON({
        agent: 'especialidad_' + specialty, effort: 'low', maxTokens: 3000,
        system: `Usted es el ${s.agent} (agente ${s.num}). Explique en lenguaje sencillo, en máximo 150 palabras, cómo aplica la ruta general al relato del cliente. Solo puede mencionar estas fuentes, por su referencia exacta: ${fuentes.map((f) => f.referencia).join('; ') || 'ninguna'}. No dé estrategia ni prometa resultados. No recomiende conciliación en derecho: el bufete solo facilita acuerdos directos.`,
        user: `Tema: ${tp.label}\nPasos generales: ${tp.pasos.join(' / ')}\nRelato del cliente:\n${String(text).slice(0, 4000)}`,
        schema: { type: 'object', additionalProperties: false, properties: { explicacion: { type: 'string' } }, required: ['explicacion'] },
      });
      const g = guard(r.explicacion);
      out.explicacion = g.text; out.generator = 'ia';
      if (g.warnings.length) out.advertencias.push('Se retiraron menciones normativas que no están en la biblioteca.');
    } catch { /* se conserva la plantilla */ }
  }
  if (out.generator === 'plantilla') ai.logTemplateRun('especialidad_' + specialty, tp.urgent ? 1 : 0);
  return out;
}

function list() {
  return Object.entries(SPECIALTIES).map(([key, s]) => ({ key, num: s.num, label: s.label, agent: s.agent, temas: s.topics.map((t) => t.label), cuando_abogada: s.cuando_abogada, nota: s.nota || null }));
}

module.exports = { SPECIALTIES, AREA_TO_SPECIALTY, classify, topicFor, guidance, sources, list };
