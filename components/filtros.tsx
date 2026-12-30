"use client";

import { Calendar, ChevronDown, RotateCcw } from "lucide-react";
import type { FiltroOpcoes } from "@/app/actions/dashboard";
import { CheckboxMultiSelect } from "@/components/checkbox-multi-select";
import { useMemo } from "react";
import { useCalendarioSuzano } from "@/lib/useCalendarioSuzano";

export interface FiltrosValues {
  mes: number;
  ano: number;
  // Meses marcados no filtro (do ano selecionado). Com 2 ou mais, o dashboard junta do
  // primeiro ao último (período contínuo De/Até). Vazio/ausente = usa só `mes`.
  meses?: number[];
  categoria: string[];
  placa: string[];
  modulo: string[];
  area: string[];
  statusVeiculo: string[];
  statusOS: string[];
  dataInicio: string;
  dataFim: string;
  filial?: string; // Apenas para admin — 'TODAS' ou ID da filial
}

// Status de OS é um conjunto fixo do fluxo de trabalho (não vem dos dados, ao contrário
// das demais opções em `opcoes`) — por isso é uma constante aqui, não um campo de FiltroOpcoes.
const STATUS_OS_OPCOES = [
  { value: "Aberta", label: "Aberta" },
  { value: "Programado", label: "Programado" },
  { value: "Fechada", label: "Fechada" },
];

interface FiltrosProps {
  opcoes: FiltroOpcoes;
  valores: FiltrosValues;
  onChange: (key: keyof FiltrosValues, value: string | number | string[] | number[]) => void;
  onReset: () => void;
  periodoLabel: string;
}

const NOMES_MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

export function Filtros({ opcoes, valores, onChange, onReset, periodoLabel }: FiltrosProps) {
  // Anos e meses saem SÓ do calendário Suzano cadastrado (funciona offline). A lista do servidor
  // (opcoes.anos) não entra: ela é fixa no código (2024, 2025, 2026) e mostrava anos sem calendário.
  // Enquanto o calendário local ainda não carregou, mostra só o ano já selecionado.
  const calendario = useCalendarioSuzano();
  const anos = useMemo(() => {
    const doCalendario = calendario.map((p) => Number(p.ano));
    const base = doCalendario.length > 0 ? doCalendario : [valores.ano];
    return Array.from(new Set(base)).filter((a) => a > 0).sort((a, b) => a - b);
  }, [calendario, valores.ano]);
  const meses = useMemo(() => {
    const doAno = valores.ano > 0 ? calendario.filter((p) => Number(p.ano) === valores.ano) : [];
    const numeros = doAno.length > 0
      ? Array.from(new Set(doAno.map((p) => Number(p.mes)))).sort((a, b) => a - b)
      : NOMES_MESES.map((_, i) => i + 1);
    return numeros.map((m) => ({ value: String(m), label: NOMES_MESES[m - 1] ?? String(m) }));
  }, [calendario, valores.ano]);

  // Ao trocar o ano, já seleciona o último mês do calendário Suzano desse ano que já começou
  // (ano passado = Dezembro; ano atual = mês operacional corrente). Sem isso, com "Todos os
  // Meses" os cards continuavam no período atual (ex.: ano 2026 mostrando Janeiro 2027).
  // Ano sem nenhum mês iniciado (futuro) ou "Todos os Anos" deixa o mês em branco.
  function trocarAno(v: string) {
    const novoAno = parseInt(v) || 0;
    onChange("ano", novoAno);
    if (novoAno <= 0) return;
    const d = new Date();
    const hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const iniciados = calendario
      .filter((p) => Number(p.ano) === novoAno && p.data_inicio <= hoje)
      .map((p) => Number(p.mes));
    const ultimo = iniciados.length > 0 ? Math.max(...iniciados) : 0;
    onChange("mes", ultimo);
    onChange("meses", ultimo > 0 ? [ultimo] : []);
  }

  // Seleção de vários meses: guarda a lista e mantém `mes` = último marcado (compatível com o
  // resto do dashboard). Marcar meses limpa as datas manuais de Início/Fim, que teriam prioridade.
  const mesesMarcados = valores.meses && valores.meses.length > 0
    ? valores.meses
    : valores.mes > 0 ? [valores.mes] : [];
  function trocarMeses(vals: string[]) {
    const nums = Array.from(new Set(vals.map((v) => parseInt(v)).filter((n) => n > 0))).sort((a, b) => a - b);
    // Período é contínuo: marcar Jan e Mar inclui Fev. Marca os meses do meio também, para a
    // seleção na tela bater com o período calculado.
    if (nums.length > 1) {
      const disponiveis = new Set(meses.map((m) => Number(m.value)));
      const ini = nums[0], fim = nums[nums.length - 1];
      nums.length = 0;
      for (let m = ini; m <= fim; m++) if (disponiveis.has(m)) nums.push(m);
    }
    onChange("meses", nums);
    onChange("mes", nums.length > 0 ? nums[nums.length - 1] : 0);
    if (nums.length > 1 && (valores.dataInicio || valores.dataFim)) {
      onChange("dataInicio", "");
      onChange("dataFim", "");
    }
  }

  return (
    <div
      className="rounded-3xl p-5 flex flex-col gap-5 w-full"
      style={{
        background: 'var(--bg-card)',
        backdropFilter: 'blur(12px)',
        border: '1px solid var(--border-color)',
        boxShadow: '0 4px 20px rgba(0,0,0,0.12)',
      }}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-1 h-5 bg-green-500 rounded-full"></div>
          <h2 className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>Filtros</h2>
          <span
            className="ml-2 text-xs px-2.5 py-1 rounded-full font-semibold"
            style={{ background: 'rgba(34,197,94,0.12)', color: 'var(--eu-green-600, #16a34a)', border: '1px solid rgba(34,197,94,0.25)' }}
          >
            {periodoLabel}
          </span>
        </div>
        <button
          onClick={onReset}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors"
          style={{
            background: 'rgba(239,68,68,0.08)',
            color: '#dc2626',
            border: '1px solid rgba(239,68,68,0.2)',
          }}
        >
          <RotateCcw size={12} />
          Limpar
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
        {/* Ano primeiro: o mês lista só os períodos do ano escolhido */}
        <SelectFilter
          value={valores.ano > 0 ? String(valores.ano) : ""}
          onChange={trocarAno}
          options={anos.map((a) => ({ value: String(a), label: String(a) }))}
          placeholder="Todos os Anos"
        />

        {/* Mês (do ano selecionado): um ou vários. Vários = período do primeiro ao último. */}
        <CheckboxMultiSelect
          values={mesesMarcados.map(String)}
          onChange={trocarMeses}
          options={meses}
          placeholder="Todos os Meses"
        />

        <div className="h-8 w-[1px] bg-zinc-100 dark:bg-zinc-800 mx-1"></div>

        <div className="flex items-center gap-2">
           <div className="relative">
             <input
               type="date"
               value={valores.dataInicio}
               onChange={(e) => onChange("dataInicio", e.target.value)}
               className="bg-white dark:bg-blue-500/5 border border-zinc-200 dark:border-blue-900/30 rounded-xl px-3 py-2 text-[13px] text-zinc-900 dark:text-zinc-300 focus:outline-none focus:ring-2 focus:ring-blue-400 shadow-sm transition-all hover:border-blue-400 w-[155px]"
             />
             <div className="absolute -top-2 left-2 px-1 bg-white dark:bg-[#0f1115] text-[10px] text-blue-600 dark:text-blue-500 font-bold uppercase tracking-wider">Início</div>
           </div>
           <div className="relative">
             <input
               type="date"
               value={valores.dataFim}
               onChange={(e) => onChange("dataFim", e.target.value)}
               className="bg-white dark:bg-blue-500/5 border border-zinc-200 dark:border-blue-900/30 rounded-xl px-3 py-2 text-[13px] text-zinc-900 dark:text-zinc-300 focus:outline-none focus:ring-2 focus:ring-blue-400 shadow-sm transition-all hover:border-blue-400 w-[155px]"
             />
             <div className="absolute -top-2 left-2 px-1 bg-white dark:bg-[#0f1115] text-[10px] text-blue-600 dark:text-blue-500 font-bold uppercase tracking-wider">Fim</div>
           </div>
        </div>

        <div className="h-8 w-[1px] bg-zinc-100 dark:bg-zinc-800 mx-1"></div>

        {/* Categoria */}
        <CheckboxMultiSelect
          values={valores.categoria}
          onChange={(v) => onChange("categoria", v)}
          options={opcoes.categorias.map((c) => ({ value: c, label: c }))}
          placeholder="Todas Categorias"
        />

        {/* Placa */}
        <CheckboxMultiSelect
          values={valores.placa}
          onChange={(v) => onChange("placa", v)}
          options={opcoes.placas.map((p) => ({ value: p, label: p }))}
          placeholder="Todas as Placas"
        />

        {/* Módulo */}
        <CheckboxMultiSelect
          values={valores.modulo}
          onChange={(v) => onChange("modulo", v)}
          options={opcoes.modulos.map((m) => ({ value: m, label: m }))}
          placeholder="Todos os Módulos"
        />

        {/* Área */}
        <CheckboxMultiSelect
          values={valores.area}
          onChange={(v) => onChange("area", v)}
          options={(opcoes.areas || []).map((a) => ({ value: a, label: a }))}
          placeholder="Todas as Áreas"
        />

        {/* Status do Veículo */}
        <CheckboxMultiSelect
          values={valores.statusVeiculo}
          onChange={(v) => onChange("statusVeiculo", v)}
          options={opcoes.statusList.map((s) => ({ value: s, label: s }))}
          placeholder="Status do Veículo"
        />

        {/* Status da OS */}
        <CheckboxMultiSelect
          values={valores.statusOS}
          onChange={(v) => onChange("statusOS", v)}
          options={STATUS_OS_OPCOES}
          placeholder="Status da OS"
          accent="amber"
        />

        {/* Filial — Visível APENAS para Administrador Geral */}
        {opcoes.filiais && opcoes.filiais.length > 0 && (
          <>
            <div className="h-8 w-[1px] bg-violet-200 dark:bg-violet-900/30 mx-1"></div>
            <div className="relative group flex-shrink-0">
              <select
                value={valores.filial || 'TODAS'}
                onChange={(e) => onChange('filial' as any, e.target.value)}
                className="appearance-none pr-9 pl-3.5 py-2 text-[13px] rounded-xl min-w-[170px] cursor-pointer transition-colors outline-none font-bold"
                style={{
                  background: 'rgba(124,58,237,0.07)',
                  color: '#7c3aed',
                  border: '1px solid rgba(124,58,237,0.25)',
                  fontWeight: 700,
                }}
              >
                <option value="TODAS">🏢 TODAS AS FILIAIS</option>
                {opcoes.filiais.map((f: any) => (
                  <option key={f.id} value={f.id}>{f.nome}</option>
                ))}
              </select>
              <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" size={14} style={{ color: '#7c3aed' }} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function SelectFilter({
  value,
  onChange,
  options,
  placeholder,
}: {
  value: string;
  onChange: (val: string) => void;
  options: { value: string; label: string }[];
  placeholder: string;
}) {
  return (
    <div className="relative group flex-shrink-0">
      <select
        value={value || ""}
        onChange={(e) => onChange(e.target.value)}
        className="appearance-none pr-9 pl-3.5 py-2 text-[13px] rounded-xl min-w-[150px] cursor-pointer transition-colors outline-none"
        style={{
          background: 'var(--bg-input)',
          color: 'var(--text-primary)',
          border: '1px solid var(--border-input)',
          fontWeight: 500,
        }}
      >
        <option value="">{placeholder}</option>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" size={14} style={{ color: 'var(--text-muted)' }} />
    </div>
  );
}
