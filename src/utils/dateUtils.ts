// Hora de Brasília sempre, independente do fuso da máquina. Sem isso, as Server
// Actions (servidor em UTC) gravavam 3h adiantado, ex.: "Gerar OS" do backlog no site.
const partesBrasilia = (d: Date = new Date()) => {
  try {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).formatToParts(d).map((x) => [x.type, x.value])
    );
    return { data: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
  } catch {
    const pad = (n: number) => String(n).padStart(2, '0');
    return {
      data: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      hora: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
    };
  }
};

export const getCurrentLocalDatetime = () => {
  const { data, hora } = partesBrasilia();
  return `${data}T${hora}`;
};

export const getCurrentLocalDate = () => partesBrasilia().data;

export const formatDateBR = (isoStr: string | null | undefined) => {
  if (!isoStr) return '--/--';
  const parts = isoStr.split('T')[0].split('-');
  if (parts.length < 3) return isoStr;
  const [year, month, day] = parts;
  return `${day}/${month}`;
};

export const formatDateFullBR = (isoStr: string | null | undefined) => {
  if (!isoStr) return '--/--/----';
  const parts = isoStr.split('T')[0].split('-');
  if (parts.length < 3) return isoStr;
  const [year, month, day] = parts;
  return `${day}/${month}/${year}`;
};

