"use client";

import React, { useState, useRef, useEffect } from 'react';
import Script from 'next/script';
import { 
  Download,
  Upload,
  Plus, 
  Search, 
  Pencil,
  Trash2,
  Truck,
  ShieldAlert,
  Loader2,
  Users,
  UserX,
  UserCheck,
  X as XIcon
} from 'lucide-react';
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/auth-context";
import { CheckboxMultiSelect } from "@/components/checkbox-multi-select";
import EquipamentoModal from './EquipamentoModal';
import { PremiumLoader } from '@/components/premium-loader';
import { 
  buscarEquipamentosComEscala, 
  excluirEquipamento, 
  excluirEquipamentosMassivo, 
  importarEquipamentos,
  buscarColaboradores,
  criarColaborador,
  atualizarColaborador,
  excluirColaborador
} from './actions';
import { useOffline } from '@/components/offline-provider';
import { localDb } from '@/lib/offline-db';

const colorMap: Record<string, string> = {
  blue: "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300",
  amber: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300",
  pink: "bg-pink-100 text-pink-700 dark:bg-pink-500/20 dark:text-pink-300",
  purple: "bg-purple-100 text-purple-700 dark:bg-purple-500/20 dark:text-purple-300",
  emerald: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
  orange: "bg-orange-100 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300",
  slate: "bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
};

export default function BaseFrotasPage() {
  const { profile } = useAuth();
  const isVisitante = profile?.role === "visitante";
  const { isOnline } = useOffline();

  const [activeTab, setActiveTab] = useState<'vehicles' | 'colaboradores'>('vehicles');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterArea, setFilterArea] = useState<string[]>([]);
  const [isPending, startTransition] = React.useTransition();

  // Colaboradores State
  const [colaboradores, setColaboradores] = useState<any[]>([]);
  const [colabLoading, setColabLoading] = useState(true);
  const [colabSearchTerm, setColabSearchTerm] = useState('');
  const [colabFilterTipo, setColabFilterTipo] = useState<string[]>([]);
  const [colabFilterStatus, setColabFilterStatus] = useState<'' | 'Ativo' | 'Inativo' | 'INSS'>('');
  const [colabFilterLocal, setColabFilterLocal] = useState<string[]>([]);
  const [colabFilterCargo, setColabFilterCargo] = useState<string[]>([]);
  const [newColab, setNewColab] = useState({
    nome: '',
    matricula: '',
    tipo: 'MECÂNICO',
    cargo: '',
    local: '',
    status: 'Ativo'
  });
  const [colabSubmitting, setColabSubmitting] = useState(false);
  // Edição/inativação (cadastro central — vale para OS, Mão de Obra, Programação etc.)
  const [editColab, setEditColab] = useState<any | null>(null);
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);

  const areaOptions = React.useMemo(() => {
    const s = new Set<string>();
    vehicles.forEach(v => { if (v.area) s.add(v.area) });
    return Array.from(s).sort();
  }, [vehicles]);
  const [selectedVehicles, setSelectedVehicles] = useState<string[]>([]);
  const [editingVehicle, setEditingVehicle] = useState<any>(null);
  const [isImporting, setIsImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      if (isOnline) {
        const data = await buscarEquipamentosComEscala();
        setVehicles(data);
        await localDb.saveMany("equipamentos", data);
        const scales = data.map((d: any) => d.escala).filter(Boolean);
        await localDb.saveMany("escala_frota", scales);
      } else {
        const stores = await localDb.getManyStores<{ equipamentos: any[]; escala_frota: any[] }>(["equipamentos", "escala_frota"]);
        const eqs = stores.equipamentos || [];
        const escalas = stores.escala_frota || [];
        const escalaMap = new Map(escalas.map((e: any) => [
          String(e.placa ?? '').toUpperCase().replace(/\s+/g, ''),
          e,
        ]));
        const joined = eqs.map((eq: any) => ({
          ...eq,
          escala: eq.escala || escalaMap.get(String(eq.placa ?? '').toUpperCase().replace(/\s+/g, '')) || null
        }));
        setVehicles(joined);
      }
    } catch (err) {
      console.error(err);
      try {
        // Fallback to local DB on any error
        const stores = await localDb.getManyStores<{ equipamentos: any[]; escala_frota: any[] }>(["equipamentos", "escala_frota"]);
        const eqs = stores.equipamentos || [];
        const escalas = stores.escala_frota || [];
        const escalaMap = new Map(escalas.map((e: any) => [
          String(e.placa ?? '').toUpperCase().replace(/\s+/g, ''),
          e,
        ]));
        const joined = eqs.map((eq: any) => ({
          ...eq,
          escala: eq.escala || escalaMap.get(String(eq.placa ?? '').toUpperCase().replace(/\s+/g, '')) || null
        }));
        setVehicles(joined);
      } catch (dbErr) {
        console.error("Local DB load failed:", dbErr);
      }
    } finally {
      setLoading(false);
    }
  };

  const loadColaboradores = async () => {
    setColabLoading(true);
    try {
      if (isOnline) {
        const data = await buscarColaboradores();
        setColaboradores(data);
        await localDb.saveMany("colaboradores", data);
      } else {
        const data = await localDb.getAll("colaboradores");
        data.sort((a: any, b: any) => String(a.nome).localeCompare(String(b.nome)));
        setColaboradores(data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setColabLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    loadColaboradores();
  }, [isOnline]);

  useEffect(() => {
    const handleSyncComplete = () => {
      loadColaboradores();
    };
    window.addEventListener("offline-sync-completed", handleSyncComplete);
    return () => {
      window.removeEventListener("offline-sync-completed", handleSyncComplete);
    };
  }, []);

  const handleAddColaborador = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColab.nome.trim()) return;

    const nomeClean = newColab.nome.trim();
    
    // Check duplication (case insensitive)
    const exists = colaboradores.some(c => c.nome.toLowerCase() === nomeClean.toLowerCase());
    if (exists) {
      alert("Já existe um colaborador cadastrado com este nome!");
      return;
    }
    const matr = newColab.matricula.trim();
    if (matr && colaboradores.some(c => String(c.matricula ?? '').trim() === matr)) {
      alert(`A matrícula ${matr} já pertence a outro colaborador.`);
      return;
    }

    setColabSubmitting(true);
    try {
      if (isOnline) {
        const res = await criarColaborador({
          ...newColab,
          nome: nomeClean
        });
        if ('error' in res) {
          alert(`Erro ao criar colaborador: ${res.error}`);
        } else {
          setNewColab({ nome: '', matricula: '', tipo: 'MECÂNICO', cargo: '', local: '', status: 'Ativo' });
          await localDb.put("colaboradores", res.data);
          setColaboradores(prev => [...prev, res.data].sort((a, b) => String(a.nome).localeCompare(String(b.nome))));
        }
      } else {
        const localItem = {
          id: `temp_colab_${Date.now()}`,
          ...newColab,
          nome: nomeClean,
          created_at: new Date().toISOString()
        };
        await localDb.put("colaboradores", localItem);
        await localDb.addToQueue("colaborador", "create", localItem);
        
        setNewColab({ nome: '', matricula: '', tipo: 'MECÂNICO', cargo: '', local: '', status: 'Ativo' });
        window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
        setColaboradores(prev => [...prev, localItem].sort((a, b) => String(a.nome).localeCompare(String(b.nome))));
      }
    } catch (err: any) {
      alert(`Erro inesperado: ${err.message}`);
    } finally {
      setColabSubmitting(false);
    }
  };

  const salvarColaborador = async (id: string, campos: Record<string, any>) => {
    const matr = String(campos.matricula ?? '').trim();
    if (matr && colaboradores.some(c => c.id !== id && String(c.matricula ?? '').trim() === matr)) {
      alert(`A matrícula ${matr} já pertence a outro colaborador.`);
      return false;
    }
    if (isOnline && !id.startsWith('temp_')) {
      const res = await atualizarColaborador(id, campos);
      if ('error' in res) { alert(`Erro ao salvar colaborador: ${res.error}`); return false; }
      await localDb.put("colaboradores", res.data);
      setColaboradores(prev => prev.map(c => c.id === id ? res.data : c));
    } else {
      const atual = colaboradores.find(c => c.id === id) || {};
      const item = { ...atual, ...campos, id };
      await localDb.put("colaboradores", item);
      await localDb.addToQueue("colaborador", "update", { id, ...campos });
      window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
      setColaboradores(prev => prev.map(c => c.id === id ? item : c));
    }
    return true;
  };

  const handleSalvarEdicao = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editColab?.nome?.trim()) return;
    setSalvandoEdicao(true);
    try {
      const { id, nome, matricula, tipo, cargo, departamento, local, status, data_admissao } = editColab;
      const ok = await salvarColaborador(id, { nome: nome.trim(), matricula: matricula || null, tipo, cargo: cargo || null, departamento: departamento || null, local: local || null, status, data_admissao: data_admissao || null });
      if (ok) setEditColab(null);
    } finally {
      setSalvandoEdicao(false);
    }
  };

  const handleAlternarAtivo = async (colab: any) => {
    const ativo = !colab.status || colab.status === 'Ativo';
    const msg = ativo
      ? `Inativar ${colab.nome}?\n\nEle deixa de aparecer nas buscas das OS. As OS já registradas continuam com o nome e a matrícula dele.`
      : `Reativar ${colab.nome}?`;
    if (!confirm(msg)) return;
    await salvarColaborador(colab.id, { status: ativo ? 'Inativo' : 'Ativo' });
  };

  const handleDeleteColaborador = async (id: string, nome: string) => {
    if (!confirm(`Tem certeza que deseja excluir o colaborador "${nome}"?`)) return;

    try {
      if (isOnline) {
        const res = await excluirColaborador(id);
        if ('error' in res) {
          alert(`Erro ao excluir colaborador: ${res.error}`);
        } else {
          await localDb.delete("colaboradores", id);
          setColaboradores(prev => prev.filter(c => c.id !== id));
        }
      } else {
        await localDb.delete("colaboradores", id);
        await localDb.addToQueue("colaborador", "delete", { id });
        window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
        setColaboradores(prev => prev.filter(c => c.id !== id));
      }
    } catch (err: any) {
      alert(`Erro inesperado: ${err.message}`);
    }
  };

  // Filtros da aba de colaboradores: busca (nome, matrícula, cargo, local, sem acento),
  // status, local e cargo. O tipo fica de fora de "colabBaseFiltrada" pra que as abas
  // de tipo mostrem a contagem já considerando os outros filtros.
  const semAcento = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
  const statusDoColab = (c: any) => (!c.status ? 'Ativo' : c.status);
  const colabBaseFiltrada = React.useMemo(() => {
    const q = semAcento(colabSearchTerm);
    return colaboradores.filter(c => {
      const matchesSearch = !q || [c.nome, c.matricula, c.cargo, c.local].some(v => semAcento(v).includes(q));
      const matchesStatus = !colabFilterStatus || statusDoColab(c) === colabFilterStatus;
      const matchesLocal = colabFilterLocal.length === 0 || colabFilterLocal.includes(c.local || '(SEM LOCAL)');
      const matchesCargo = colabFilterCargo.length === 0 || colabFilterCargo.includes(c.cargo || '(SEM CARGO)');
      return matchesSearch && matchesStatus && matchesLocal && matchesCargo;
    });
  }, [colaboradores, colabSearchTerm, colabFilterStatus, colabFilterLocal, colabFilterCargo]);

  const filteredColaboradores = React.useMemo(
    () => colabBaseFiltrada.filter(c => colabFilterTipo.length === 0 || colabFilterTipo.includes(c.tipo || 'MECÂNICO')),
    [colabBaseFiltrada, colabFilterTipo]
  );

  const contagemTipoColab = React.useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of colabBaseFiltrada) { const t = c.tipo || 'MECÂNICO'; m[t] = (m[t] || 0) + 1; }
    return m;
  }, [colabBaseFiltrada]);

  const contagemStatusColab = React.useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of colaboradores) { const st = statusDoColab(c); m[st] = (m[st] || 0) + 1; }
    return m;
  }, [colaboradores]);

  const opcoesLocalColab = React.useMemo(() => {
    const set = new Set(colaboradores.map(c => c.local || '(SEM LOCAL)'));
    return Array.from(set).sort((a, b) => a.localeCompare(b)).map(v => ({ value: v, label: v }));
  }, [colaboradores]);

  const opcoesCargoColab = React.useMemo(() => {
    const set = new Set(colaboradores.map(c => c.cargo || '(SEM CARGO)'));
    return Array.from(set).sort((a, b) => a.localeCompare(b)).map(v => ({ value: v, label: v }));
  }, [colaboradores]);

  const colabFiltrosAtivos = !!colabSearchTerm || !!colabFilterStatus || colabFilterTipo.length > 0 || colabFilterLocal.length > 0 || colabFilterCargo.length > 0;
  const limparFiltrosColab = () => {
    setColabSearchTerm(''); setColabFilterStatus(''); setColabFilterTipo([]); setColabFilterLocal([]); setColabFilterCargo([]);
  };

  const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.checked) {
      setSelectedVehicles(vehicles.map(v => v.id));
    } else {
      setSelectedVehicles([]);
    }
  };

  const handleSelectVehicle = (id: string) => {
    if (selectedVehicles.includes(id)) {
      setSelectedVehicles(selectedVehicles.filter(p => p !== id));
    } else {
      setSelectedVehicles([...selectedVehicles, id]);
    }
  };

  const handleDelete = async (vehicle: any) => {
    if (confirm(`Tem certeza que deseja excluir o veículo ${vehicle.placa}?`)) {
      if (isOnline) {
        const res = await excluirEquipamento(vehicle.id);
        if ('error' in res) alert(res.error);
        else loadData();
      } else {
        await localDb.delete("equipamentos", vehicle.id);
        await localDb.addToQueue("equipamentos", "delete", { id: vehicle.id });
        window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
        setVehicles(prev => prev.filter(v => v.id !== vehicle.id));
      }
    }
  };

  const handleBatchDelete = async () => {
    if (confirm(`Tem certeza que deseja excluir os ${selectedVehicles.length} veículos selecionados?`)) {
      if (isOnline) {
        const res = await excluirEquipamentosMassivo(selectedVehicles);
        if ('error' in res) alert(res.error);
        else {
          setSelectedVehicles([]);
          loadData();
        }
      } else {
        const ids = [...selectedVehicles];
        await localDb.deleteMany("equipamentos", ids);
        await localDb.addToQueue("equipamentos", "bulk_delete", ids);
        window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
        setVehicles(prev => prev.filter(v => !ids.includes(v.id)));
        setSelectedVehicles([]);
      }
    }
  };

  const handleImportExcel = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const XLSX = (window as any).XLSX;
    if (!XLSX) {
      alert("A biblioteca do Excel ainda está carregando.");
      return;
    }

    setIsImporting(true);
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const data = new Uint8Array(event.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const json = XLSX.utils.sheet_to_json(worksheet);
        
        const res = await importarEquipamentos(json);
        if ('error' in res) {
          alert(`Erro na importação: ${res.error}`);
        } else {
          alert(`${res.count} veículos processados com sucesso!`);
          loadData();
        }
      } catch (err) {
        console.error(err);
        alert("Erro ao processar arquivo Excel.");
      } finally {
        setIsImporting(false);
      }
    };
    reader.readAsArrayBuffer(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const exportToExcel = () => {
    const XLSX = (window as any).XLSX;
    if (!XLSX) return;
    const worksheet = XLSX.utils.json_to_sheet(vehicles);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Frotas");
    XLSX.writeFile(workbook, "base_frotas.xlsx");
  };

  const filteredVehicles = React.useMemo(() => {
    const q = searchTerm.toLowerCase();
    return vehicles.filter(v => {
      const matchesSearch = !q || 
        v.placa?.toLowerCase().includes(q) ||
        v.tipo?.toLowerCase().includes(q) ||
        v.modulo?.toLowerCase().includes(q);
      
      const matchesArea = filterArea.length === 0 || filterArea.includes(v.area);
      
      return matchesSearch && matchesArea;
    });
  }, [vehicles, searchTerm, filterArea]);

  const getTipoColor = (tipo: string) => {
    if (!tipo) return 'slate';
    const t = tipo.toUpperCase();
    if (t.includes('COMBOIO')) return 'blue';
    if (t.includes('MUNCK')) return 'amber';
    if (t.includes('MULTIFUNCIONAL')) return 'pink';
    if (t.includes('PIPA')) return 'purple';
    if (t.includes('ESCAVADEIRA')) return 'orange';
    if (t.includes('CARRETAGEM')) return 'emerald';
    return 'slate';
  };

  return (
    <div className="p-5 md:p-8 flex flex-col gap-6 bg-zinc-50 dark:bg-zinc-950 min-h-screen">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-blue-100 dark:bg-blue-500/20 rounded-xl">
            <Truck className="w-6 h-6 text-blue-600 dark:text-blue-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#1e293b] dark:text-zinc-100">Base de Frotas</h1>
            <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
              Cadastro completo dos veículos e equipamentos (Sincronizado com Supabase)
            </p>
          </div>
        </div>

        {activeTab === 'vehicles' && (
          <div className="flex flex-wrap items-center gap-3 self-end md:self-auto">
            {!isVisitante ? (
              <>
                <input type="file" accept=".xlsx,.xls,.csv" ref={fileInputRef} onChange={handleImportExcel} className="hidden" />
                <button 
                  onClick={() => fileInputRef.current?.click()} 
                  disabled={isImporting}
                  className={cn(
                    "flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors shadow-sm",
                    isImporting ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
                  )}
                >
                  {isImporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload size={16} />}
                  {isImporting ? "Importando..." : "Importar Excel"}
                </button>
                <button 
                  onClick={() => { setEditingVehicle(null); setIsModalOpen(true); }}
                  className="flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors shadow-sm"
                >
                  <Plus size={16} /> Novo Veículo
                </button>
              </>
            ) : (
              <div className="flex items-center gap-2 px-4 py-2 bg-zinc-100 dark:bg-zinc-800 text-zinc-500 rounded-lg text-sm border border-zinc-200 dark:border-zinc-700 shadow-sm">
                <ShieldAlert size={16} />
                <span>Somente Leitura</span>
              </div>
            )}
            <button onClick={exportToExcel} className="flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-emerald-600 dark:text-emerald-400 bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-800 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-900/20 transition-colors shadow-sm">
              <Download size={16} /> Exportar Excel
            </button>
          </div>
        )}
        {activeTab === 'colaboradores' && isVisitante && (
          <div className="flex items-center gap-2 px-4 py-2 bg-zinc-100 dark:bg-zinc-800 text-zinc-500 rounded-lg text-sm border border-zinc-200 dark:border-zinc-700 shadow-sm">
            <ShieldAlert size={16} />
            <span>Somente Leitura</span>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex gap-2 p-1.5 bg-zinc-100 dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 backdrop-blur-sm self-start">
        <button
          onClick={() => setActiveTab('vehicles')}
          className={cn(
            "px-6 py-2.5 text-xs font-black uppercase tracking-widest rounded-xl transition-all outline-none",
            activeTab === 'vehicles' 
              ? "bg-white dark:bg-zinc-850 text-blue-600 dark:text-blue-400 shadow-sm" 
              : "text-zinc-400 hover:text-zinc-650"
          )}
        >
          Frota / Equipamentos
        </button>
        <button
          onClick={() => setActiveTab('colaboradores')}
          className={cn(
            "px-6 py-2.5 text-xs font-black uppercase tracking-widest rounded-xl transition-all outline-none",
            activeTab === 'colaboradores' 
              ? "bg-white dark:bg-zinc-850 text-blue-600 dark:text-blue-400 shadow-sm" 
              : "text-zinc-400 hover:text-zinc-650"
          )}
        >
          Controle de Colaboradores
        </button>
      </div>

      {activeTab === 'vehicles' ? (
        <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-sm flex flex-col w-full">
          <div className="p-5 border-b border-slate-100 dark:border-slate-700/50 flex flex-col md:flex-row justify-between items-center gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">Veículos ({vehicles.length})</h2>
              {selectedVehicles.length > 0 && !isVisitante && (
                <button onClick={handleBatchDelete} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-900/30 rounded-lg hover:bg-red-100 dark:hover:bg-red-500/20 transition-colors">
                  <Trash2 size={14} /> Excluir Selecionados ({selectedVehicles.length})
                </button>
              )}
            </div>
            
            <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
              <CheckboxMultiSelect
                values={filterArea}
                onChange={setFilterArea}
                options={areaOptions.map(a => ({ value: a, label: a.toUpperCase() }))}
                placeholder="TODAS"
              />

              <div className="relative w-full md:w-80">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <input 
                  type="text"
                  placeholder="Buscar por placa, tipo ou módulo..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-zinc-900 dark:text-white placeholder:text-zinc-400 font-bold"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-[13px] text-slate-500 dark:text-slate-400 font-semibold bg-slate-50 border-b border-slate-100 dark:bg-slate-900/50 dark:border-slate-700/50">
                <tr>
                  <th className="py-4 px-6 w-12">
                    <input type="checkbox" onChange={handleSelectAll} checked={vehicles.length > 0 && selectedVehicles.length === vehicles.length} className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500" />
                  </th>
                  <th className="py-4 px-6 font-semibold">Placa</th>
                  <th className="py-4 px-6 font-semibold">Tipo</th>
                  <th className="py-4 px-6 font-semibold">Categoria</th>
                  <th className="py-4 px-6 font-semibold">Módulo</th>
                  <th className="py-4 px-6 font-semibold">Área</th>
                  <th className="py-4 px-6 font-semibold">Horímetro Atual</th>
                  <th className="py-4 px-6 font-semibold">Carga Horária</th>
                  <th className="py-4 px-6 font-semibold">Período</th>
                  <th className="py-4 px-6 font-semibold">Status</th>
                  <th className="py-4 px-6 font-semibold text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                {loading ? (
                  <tr>
                    <td colSpan={11} className="py-20 text-center">
                      <PremiumLoader type="squares-sequential" text="Carregando Frota" subtext="Acessando base central..." />
                    </td>
                  </tr>
                ) : filteredVehicles.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-20 text-center">
                      <div className="flex flex-col items-center gap-2 text-zinc-400">
                        <Search size={32} className="opacity-20" />
                        <p className="text-sm font-medium">Nenhum veículo encontrado para "{searchTerm}"</p>
                      </div>
                    </td>
                  </tr>
                ) : filteredVehicles.map((vehicle) => (
                  <tr key={vehicle.id} className={cn("transition-colors", selectedVehicles.includes(vehicle.id) ? "bg-blue-50/50 dark:bg-blue-500/5" : "hover:bg-slate-50/50 dark:hover:bg-slate-800/50")}>
                    <td className="py-3.5 px-6">
                      <input type="checkbox" onChange={() => handleSelectVehicle(vehicle.id)} checked={selectedVehicles.includes(vehicle.id)} className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500" />
                    </td>
                    <td className="py-3.5 px-6 font-bold text-blue-600 dark:text-blue-400 uppercase">
                      <button 
                        onClick={() => { setEditingVehicle(vehicle); setIsModalOpen(true); }}
                        className="hover:underline focus:outline-none"
                      >
                        {vehicle.placa}
                      </button>
                    </td>
                    <td className="py-3.5 px-6">
                      <span className={cn("px-2.5 py-1 text-xs font-semibold rounded-md uppercase tracking-wide", colorMap[getTipoColor(vehicle.tipo)] || colorMap.slate)}>
                        {vehicle.tipo}
                      </span>
                    </td>
                    <td className="py-3.5 px-6">
                      <span className="px-2.5 py-1 text-xs font-semibold rounded-md bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300 uppercase tracking-wide">
                        {vehicle.categoria}
                      </span>
                    </td>
                    <td className="py-3.5 px-6 text-slate-600 dark:text-slate-300 uppercase">{vehicle.modulo}</td>
                    <td className="py-3.5 px-6 text-slate-600 dark:text-slate-300 uppercase">{vehicle.area || '-'}</td>
                    <td className="py-3.5 px-6 text-slate-600 dark:text-slate-300 font-mono">{vehicle.ultimo_hist || vehicle.ultimoHist || 0}h</td>
                    <td className="py-3.5 px-6">
                      {vehicle.escala ? (
                        <span className="px-2.5 py-1 text-xs font-bold rounded-md bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300 uppercase">
                          {vehicle.escala.carga_horaria}h/dia
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400 italic">—</span>
                      )}
                    </td>
                    <td className="py-3.5 px-6">
                      {vehicle.escala ? (
                        <span className="px-2.5 py-1 text-xs font-semibold rounded-md bg-amber-50 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300 font-mono">
                          {vehicle.escala.periodo_inicio?.slice(0,5)} → {vehicle.escala.periodo_fim?.slice(0,5)}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400 italic">24h (padrão)</span>
                      )}
                    </td>
                    <td className="py-3.5 px-6">
                      <span className={cn(
                        "px-2.5 py-1 text-[10px] font-bold rounded-full uppercase tracking-wider border",
                        vehicle.status === 'Inativo' 
                          ? "bg-red-50 text-red-600 border-red-100 dark:bg-red-500/10 dark:text-red-400 dark:border-red-900/30" 
                          : "bg-emerald-50 text-emerald-600 border-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-900/30"
                      )}>
                        {vehicle.status || 'Ativo'}
                      </span>
                    </td>
                    <td className="py-3.5 px-6">
                      <div className="flex items-center justify-end gap-2">
                        {!isVisitante && (
                          <>
                            <button onClick={() => { setEditingVehicle(vehicle); setIsModalOpen(true); }} className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-500/10 rounded transition-colors" title="Editar">
                              <Pencil size={16} />
                            </button>
                            <button onClick={() => handleDelete(vehicle)} className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10 rounded transition-colors" title="Excluir">
                              <Trash2 size={16} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-sm flex flex-col w-full">
          <div className="p-5 border-b border-slate-100 dark:border-slate-700/50 flex flex-col md:flex-row justify-between items-center gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                Colaboradores ({colabFiltrosAtivos ? `${filteredColaboradores.length} de ${colaboradores.length}` : colaboradores.length})
              </h2>
            </div>
            
            <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
              <select
                value={colabFilterStatus}
                onChange={(e) => setColabFilterStatus(e.target.value as any)}
                className="py-2 px-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-sm text-zinc-700 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                title="Filtrar por status"
              >
                <option value="">Status: todos</option>
                <option value="Ativo">Ativos ({contagemStatusColab['Ativo'] || 0})</option>
                <option value="Inativo">Inativos ({contagemStatusColab['Inativo'] || 0})</option>
                {(contagemStatusColab['INSS'] || 0) > 0 && <option value="INSS">INSS ({contagemStatusColab['INSS']})</option>}
              </select>
              <CheckboxMultiSelect
                values={colabFilterLocal}
                onChange={setColabFilterLocal}
                options={opcoesLocalColab}
                placeholder="Local: todos"
              />
              <CheckboxMultiSelect
                values={colabFilterCargo}
                onChange={setColabFilterCargo}
                options={opcoesCargoColab}
                placeholder="Cargo: todos"
              />
              <div className="relative w-full md:w-72">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <input 
                  type="text"
                  placeholder="Buscar nome, matrícula, cargo, local..."
                  value={colabSearchTerm}
                  onChange={(e) => setColabSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-zinc-900 dark:text-white placeholder:text-zinc-400 font-bold"
                />
              </div>
            </div>
          </div>

          <div className="px-5 pt-4 flex flex-wrap items-center gap-2">
            {[
              { value: '', label: 'Todos', n: colabBaseFiltrada.length },
              { value: 'MECÂNICO', label: 'Mecânicos', n: contagemTipoColab['MECÂNICO'] || 0 },
              { value: 'MOTORISTA', label: 'Motoristas', n: contagemTipoColab['MOTORISTA'] || 0 },
              { value: 'ADMINISTRATIVO', label: 'Administrativos', n: contagemTipoColab['ADMINISTRATIVO'] || 0 },
            ].map(aba => {
              const ativa = aba.value === '' ? colabFilterTipo.length === 0 : colabFilterTipo.length === 1 && colabFilterTipo[0] === aba.value;
              return (
                <button
                  key={aba.value || 'todos'}
                  type="button"
                  onClick={() => setColabFilterTipo(aba.value ? [aba.value] : [])}
                  className={cn(
                    "px-3.5 py-1.5 rounded-full text-xs font-bold border transition-colors",
                    ativa
                      ? "bg-blue-600 text-white border-blue-600"
                      : "bg-white dark:bg-zinc-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-zinc-700 hover:border-blue-300 hover:text-blue-600"
                  )}
                >
                  {aba.label} <span className={cn("ml-1 tabular-nums", ativa ? "text-blue-100" : "text-slate-400")}>{aba.n}</span>
                </button>
              );
            })}
            {colabFiltrosAtivos && (
              <button
                type="button"
                onClick={limparFiltrosColab}
                className="ml-auto px-3 py-1.5 rounded-full text-xs font-semibold text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
              >
                Limpar filtros
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6">
            {!isVisitante && (
              <div className="md:col-span-1 bg-zinc-50/50 dark:bg-zinc-900/40 border border-zinc-200/60 dark:border-zinc-800/80 rounded-2xl p-5 flex flex-col gap-4 self-start">
                <div>
                  <h3 className="text-sm font-bold text-zinc-800 dark:text-zinc-200">Cadastrar Colaborador</h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                    Adicione novos mecânicos ou técnicos à base. Eles ficarão disponíveis para seleção no Backlog.
                  </p>
                </div>
                <form onSubmit={handleAddColaborador} className="flex flex-col gap-3">
                  <input 
                    type="text"
                    placeholder="Nome completo..."
                    value={newColab.nome}
                    onChange={(e) => setNewColab({ ...newColab, nome: e.target.value })}
                    className="w-full px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-zinc-900 dark:text-white placeholder:text-zinc-400 font-bold"
                    required
                  />
                  <input 
                    type="text"
                    placeholder="Matrícula"
                    value={newColab.matricula}
                    onChange={(e) => setNewColab({ ...newColab, matricula: e.target.value })}
                    className="w-full px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-zinc-900 dark:text-white placeholder:text-zinc-400"
                  />
                  <select
                    value={newColab.tipo}
                    onChange={(e) => setNewColab({ ...newColab, tipo: e.target.value })}
                    className="w-full px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-zinc-900 dark:text-white"
                  >
                    <option value="MECÂNICO">Mecânico</option>
                    <option value="MOTORISTA">Motorista</option>
                    <option value="ADMINISTRATIVO">Administrativo</option>
                  </select>
                  <input 
                    type="text"
                    placeholder="Cargo Básico / Função"
                    value={newColab.cargo}
                    onChange={(e) => setNewColab({ ...newColab, cargo: e.target.value })}
                    className="w-full px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-zinc-900 dark:text-white placeholder:text-zinc-400"
                  />
                  <input 
                    type="text"
                    placeholder="Local / Base"
                    value={newColab.local}
                    onChange={(e) => setNewColab({ ...newColab, local: e.target.value })}
                    className="w-full px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-zinc-900 dark:text-white placeholder:text-zinc-400"
                  />
                  <select
                    value={newColab.status}
                    onChange={(e) => setNewColab({ ...newColab, status: e.target.value })}
                    className="w-full px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-zinc-900 dark:text-white"
                  >
                    <option value="Ativo">Ativo</option>
                    <option value="INSS">INSS</option>
                    <option value="Férias">Férias</option>
                    <option value="Inativo">Inativo</option>
                  </select>
                  <button
                    type="submit"
                    disabled={colabSubmitting}
                    className="flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-xl hover:bg-blue-700 transition-colors shadow-sm disabled:opacity-50"
                  >
                    {colabSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus size={16} />}
                    Adicionar Colaborador
                  </button>
                </form>
              </div>
            )}

            <div className={cn("overflow-hidden rounded-2xl border border-slate-100 dark:border-zinc-800 bg-white dark:bg-slate-805", isVisitante ? "md:col-span-3" : "md:col-span-2")}>
              <table className="w-full text-sm text-left">
                <thead className="text-[13px] text-slate-500 dark:text-slate-400 font-semibold bg-slate-50 border-b border-slate-100 dark:bg-slate-900/50 dark:border-slate-700/50">
                  <tr>
                    <th className="py-3 px-5 font-semibold">Matrícula</th>
                    <th className="py-3 px-5 font-semibold">Nome do Colaborador</th>
                    <th className="py-3 px-5 font-semibold">Tipo</th>
                    <th className="py-3 px-5 font-semibold">Cargo</th>
                    <th className="py-3 px-5 font-semibold">Local</th>
                    <th className="py-3 px-5 font-semibold">Status</th>
                    {!isVisitante && <th className="py-3 px-5 font-semibold text-right">Ações</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                  {colabLoading ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center">
                        <PremiumLoader type="squares-sequential" text="Carregando colaboradores" subtext="Acessando base central..." />
                      </td>
                    </tr>
                  ) : filteredColaboradores.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center">
                        <div className="flex flex-col items-center gap-2 text-zinc-400">
                          <Search size={24} className="opacity-25" />
                          <p className="text-sm font-medium">Nenhum colaborador encontrado</p>
                        </div>
                      </td>
                    </tr>
                  ) : filteredColaboradores.map((colab) => (
                    <tr key={colab.id} className="hover:bg-slate-50/50 dark:hover:bg-zinc-850/50 transition-colors">
                      <td className="py-3 px-5 text-slate-500 dark:text-slate-400 font-mono text-xs">
                        {colab.matricula || '-'}
                      </td>
                      <td className="py-3 px-5 font-bold text-zinc-800 dark:text-zinc-200">
                        {colab.nome}
                      </td>
                      <td className="py-3 px-5">
                        <span className={cn("px-2 py-1 text-[10px] font-bold rounded uppercase", (colab.tipo || 'MECÂNICO') === 'MOTORISTA' ? "bg-purple-100 text-purple-700 dark:bg-purple-500/20 dark:text-purple-300" : colab.tipo === 'ADMINISTRATIVO' ? "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300" : "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300")}>
                          {colab.tipo || 'MECÂNICO'}
                        </span>
                      </td>
                      <td className="py-3 px-5 text-slate-500 dark:text-slate-400 text-xs">
                        {colab.cargo || '-'}
                      </td>
                      <td className="py-3 px-5 text-slate-500 dark:text-slate-400 text-xs">
                        {colab.local || '-'}
                      </td>
                      <td className="py-3 px-5">
                        {colab.id.startsWith('temp_') ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-bold rounded-full bg-amber-50 text-amber-600 border border-amber-100 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-900/30">
                            <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            Offline
                          </span>
                        ) : colab.status === 'Ativo' || !colab.status ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-900/30">
                            Ativo
                          </span>
                        ) : colab.status === 'INSS' ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-bold rounded-full bg-red-50 text-red-600 border border-red-100 dark:bg-red-500/10 dark:text-red-400 dark:border-red-900/30">
                            INSS
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-bold rounded-full bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                            {colab.status}
                          </span>
                        )}
                      </td>
                      {!isVisitante && (
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          <button
                            onClick={() => setEditColab({ ...colab, matricula: colab.matricula || '', cargo: colab.cargo || '', departamento: colab.departamento || '', local: colab.local || '', status: colab.status || 'Ativo', tipo: colab.tipo || 'MECÂNICO', data_admissao: colab.data_admissao || '' })}
                            className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-500/10 rounded transition-colors"
                            title="Editar"
                          >
                            <Pencil size={16} />
                          </button>
                          <button
                            onClick={() => handleAlternarAtivo(colab)}
                            className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-500/10 rounded transition-colors"
                            title={!colab.status || colab.status === 'Ativo' ? 'Inativar' : 'Reativar'}
                          >
                            {!colab.status || colab.status === 'Ativo' ? <UserX size={16} /> : <UserCheck size={16} />}
                          </button>
                          <button
                            onClick={() => handleDeleteColaborador(colab.id, colab.nome)} 
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10 rounded transition-colors"
                            title="Excluir"
                          >
                            <Trash2 size={16} />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {editColab && (
        <div className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/50" onClick={() => !salvandoEdicao && setEditColab(null)} />
          <form onSubmit={handleSalvarEdicao} className="relative w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white dark:bg-zinc-900 p-5 shadow-2xl flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-zinc-900 dark:text-white">Editar colaborador</h3>
              <button type="button" onClick={() => setEditColab(null)} className="p-1.5 rounded-full text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="Fechar"><XIcon size={18} /></button>
            </div>
            <p className="text-[11px] text-zinc-500">As OS já registradas guardam o nome e a matrícula do dia — editar aqui não altera o histórico.</p>
            {([
              ['nome', 'Nome completo', 'text'],
              ['matricula', 'Matrícula', 'text'],
              ['cargo', 'Cargo / Função', 'text'],
              ['departamento', 'Departamento / Setor', 'text'],
              ['local', 'Local / Base', 'text'],
              ['data_admissao', 'Data de admissão', 'date'],
            ] as const).map(([campo, rotulo, tipoInput]) => (
              <label key={campo} className="flex flex-col gap-1">
                <span className="text-[11px] font-bold text-zinc-500 uppercase tracking-wide">{rotulo}</span>
                <input
                  type={tipoInput}
                  value={editColab[campo] ?? ''}
                  required={campo === 'nome'}
                  onChange={(e) => setEditColab((p: any) => ({ ...p, [campo]: e.target.value }))}
                  className="w-full px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-zinc-900 dark:text-white"
                />
              </label>
            ))}
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-bold text-zinc-500 uppercase tracking-wide">Tipo</span>
                <select value={editColab.tipo} onChange={(e) => setEditColab((p: any) => ({ ...p, tipo: e.target.value }))} className="w-full px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-sm text-zinc-900 dark:text-white">
                  <option value="MECÂNICO">Mecânico</option>
                  <option value="MOTORISTA">Motorista</option>
                  <option value="ADMINISTRATIVO">Administrativo</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-bold text-zinc-500 uppercase tracking-wide">Situação</span>
                <select value={editColab.status} onChange={(e) => setEditColab((p: any) => ({ ...p, status: e.target.value }))} className="w-full px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-sm text-zinc-900 dark:text-white">
                  <option value="Ativo">Ativo</option>
                  <option value="INSS">INSS</option>
                  <option value="Férias">Férias</option>
                  <option value="Inativo">Inativo</option>
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-2">
              <button type="button" onClick={() => setEditColab(null)} className="px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700 text-sm font-bold text-zinc-700 dark:text-zinc-200">Cancelar</button>
              <button type="submit" disabled={salvandoEdicao} className="flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-xl hover:bg-blue-700 disabled:opacity-50">
                {salvandoEdicao && <Loader2 className="w-4 h-4 animate-spin" />} Salvar
              </button>
            </div>
          </form>
        </div>
      )}

      <EquipamentoModal
        isOpen={isModalOpen} 
        onClose={() => { setIsModalOpen(false); loadData(); }} 
        editingVehicle={editingVehicle} 
      />
      
      <Script src="https://cdn.sheetjs.com/xlsx-0.20.1/package/dist/xlsx.full.min.js" strategy="lazyOnload" />
    </div>
  );
}
