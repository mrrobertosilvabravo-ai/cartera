// Horas y fechas en la zona horaria de cada bolsa (con cambios de horario incluidos).
// Reemplaza a Utilities.formatDate de Google Apps Script. "ahora" se puede
// cambiar en las pruebas para simular cualquier día y hora.

const DIA = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const formatos = new Map();

function partes(fecha, tz) {
  let f = formatos.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatos.set(tz, f);
  }
  const o = {};
  for (const p of f.formatToParts(fecha)) o[p.type] = p.value;
  return { yyyy: o.year, MM: o.month, dd: o.day, HH: String(+o.hour % 24).padStart(2, '0'), mm: o.minute, ss: o.second, u: DIA[o.weekday] };
}

// Formatos usados: yyyy MM M dd d HH H mm m ss u (u = día de la semana, 1 = lunes).
export function formatDate(fecha, tz, patron) {
  const p = partes(fecha, tz);
  return patron.replace(/yyyy|MM|dd|HH|mm|ss|M|d|H|m|u/g, (t) => {
    switch (t) {
      case 'M': return String(+p.MM);
      case 'd': return String(+p.dd);
      case 'H': return String(+p.HH);
      case 'm': return String(+p.mm);
      default: return String(p[t]);
    }
  });
}

// Semana ISO (lunes a domingo) de una fecha AAAA-MM-DD: "AAAA-Sss".
export function semanaISO(fechaTxt) {
  const d = new Date(fechaTxt + 'T12:00:00Z'), dia = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dia + 3);                       // jueves de esa semana
  const anio = d.getUTCFullYear(), primero = new Date(Date.UTC(anio, 0, 4));
  const n = 1 + Math.round(((d - primero) / 864e5 - 3 + ((primero.getUTCDay() + 6) % 7)) / 7);
  return `${anio}-S${String(n).padStart(2, '0')}`;
}

export function crearReloj(ahora = () => new Date()) {
  const hora = (tz) => {
    const p = partes(ahora(), tz);
    return { date: `${p.yyyy}-${p.MM}-${p.dd}`, min: +p.HH * 60 + +p.mm, dow: p.u };
  };
  return { ahora, hora, formatDate };
}
