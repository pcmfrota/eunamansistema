'use client'

import React, { useState, useMemo, useEffect, useRef } from 'react'
import {
  Grid,
  Search,
  Filter,
  Plus,
  X,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  Droplets,
  Camera,
  FileText,
  Trash2,
  Check,
  ZoomIn,
  Download,
  MoreVertical,
  ArrowLeft,
  ChevronDown,
  ClipboardList,
  Target,
  Eye,
  FileDown,
  Share2
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { format, startOfMonth, endOfMonth, eachDayOfInterval, isSameDay, getDay, getISOWeek, addMonths, subMonths } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { Lavagem, saveLavagem, deleteLavagem, validarLavagem, getLavagemImagens } from './actions'
import { useOffline } from '@/components/offline-provider'
import { localDb } from '@/lib/offline-db'
import { SearchableSelect } from '@/components/SearchableSelect'
import { CheckboxMultiSelect } from '@/components/checkbox-multi-select'
import { useAuth } from '@/components/auth-context'
import FichaPreviewModal from '@/components/FichaPreviewModal'
import { gerarFichaLavagemPDF, gerarHtmlFichaLavagem } from './pdfFicha'

// Safe date formatter to prevent RangeError from date-fns
const safeFormatDate = (dateVal: any, formatPattern: string, options?: any) => {
  if (!dateVal) return '-';
  try {
    let dateObj: Date;
    if (dateVal instanceof Date) {
      dateObj = dateVal;
    } else {
      const dateStr = String(dateVal);
      const cleanStr = dateStr.includes(' ') ? dateStr.replace(' ', 'T') : dateStr;
      const finalStr = cleanStr.includes('T') ? cleanStr : cleanStr + 'T12:00:00';
      dateObj = new Date(finalStr);
    }
    if (isNaN(dateObj.getTime())) return '-';
    return format(dateObj, formatPattern, options);
  } catch (e) {
    return '-';
  }
};

interface LavagensClientProps {
  initialLavagens: Lavagem[]
  equipamentos: any[]
  colaboradores: any[]
  currentMes: number
  currentAno: number
}

const STATUS_COLORS = {
  'Lavado': 'bg-emerald-500',
  'Pendente': 'bg-amber-500',
  'Não realizado': 'bg-red-500',
  'default': 'bg-zinc-200 dark:bg-zinc-800'
}

// Checklist do que foi lavado — diferente pra caminhão (frota pesada) e carro (frota leve),
// já que a lavagem de cada um envolve itens bem diferentes. Mostrado no lançamento e
// reaproveitado na ficha em PDF.
const ITENS_LAVAGEM_PESADO = [
  'Cabine (Externa)',
  'Cabine (Interna)',
  'Carroceria / Caçamba',
  'Chassi / Parte de Baixo',
  'Rodas e Pneus',
  'Motor',
  'Para-brisa e Vidros',
  'Tanque de Combustível',
]

const ITENS_LAVAGEM_LEVE = [
  'Lavagem Externa',
  'Lavagem Interna',
  'Rodas e Pneus',
  'Vidros e Retrovisores',
]

const BLANK_MODAL_DATA = {
  id: '',
  placa: '',
  data: format(new Date(), 'yyyy-MM-dd'),
  colaborador: '',
  // Vazio força a tela de escolha (Caminhão x Carro) a aparecer antes do formulário —
  // só fica preenchido quando vem de uma célula do Calendário (que já sabe a categoria
  // do equipamento) ou depois que o usuário escolhe manualmente.
  tipo_frota: '' as '' | 'pesado' | 'leve',
  horimetro: '',
  km: '',
  lavagem_realizada: true,
  observacoes: '',
  itens_lavados: [] as string[],
  imagem_1_url: '',
  imagem_2_url: '',
  imagem_3_url: '',
  imagem_horimetro_url: '',
  assinatura_url: ''
}

// Helper para compressão de imagem via canvas para ~50KB
const compressBase64 = (dataUrl: string, maxWidth = 800, maxHeight = 800, quality = 0.6): Promise<string> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.src = dataUrl;
    img.onload = () => {
      const canvas = document.createElement("canvas");
      let w = img.width;
      let h = img.height;
      if (w > h) {
        if (w > maxWidth) {
          h = Math.round((h * maxWidth) / w);
          w = maxWidth;
        }
      } else {
        if (h > maxHeight) {
          w = Math.round((w * maxHeight) / h);
          h = maxHeight;
        }
      }
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      } else {
        resolve(dataUrl);
      }
    };
    img.onerror = () => {
      resolve(dataUrl);
    };
  });
};

type Tab = 'menu' | 'painel' | 'calendario-pesados' | 'calendario-leves' | 'galeria' | 'historico'

export default function LavagensClient({ initialLavagens, equipamentos, colaboradores, currentMes, currentAno }: LavagensClientProps) {
  const { isOnline } = useOffline()
  const { profile } = useAuth()
  const [mounted, setMounted] = useState(false)
  // Tela inicial é o menu de cards — mais limpa, principalmente pra uso no app.
  const [tab, setTab] = useState<Tab>('menu')
  const [showFiltros, setShowFiltros] = useState(false)
  const [lavagens, setLavagens] = useState<Lavagem[]>(initialLavagens)
  const [selectedLavagem, setSelectedLavagem] = useState<Lavagem | null>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [isPanelOpen, setIsPanelOpen] = useState(false)
  const [activeDate, setActiveDate] = useState(new Date(currentAno, currentMes - 1))
  const [searchTerm, setSearchTerm] = useState('')
  // Multi-seleção — vazio = sem filtro (mostra tudo), igual ao padrão do Dashboard.
  const [filterStatus, setFilterStatus] = useState<string[]>([])
  const [filterArea, setFilterArea] = useState<string[]>([])
  // Alterna qual frota o Painel mostra — evita ter que rolar a tela pra ver a outra.
  const [painelVista, setPainelVista] = useState<'pesada' | 'leve'>('pesada')
  // Preenchido só após salvar com sucesso — troca o formulário do lançamento pela tela de
  // "Lavagem registrada" com a opção de ver/baixar a ficha em PDF.
  const [savedRecord, setSavedRecord] = useState<any | null>(null)
  const [showModalPreview, setShowModalPreview] = useState(false)
  // Ficha aberta pra pré-visualização a partir do Histórico ou do painel de Detalhes.
  const [previewLavagem, setPreviewLavagem] = useState<Lavagem | null>(null)

  const isEquipamentoAtivo = (eq: any) => {
    if (!eq) return false
    const st = String(eq.status || 'Ativo').toUpperCase().trim()
    return st !== 'INATIVO' && st !== 'BAIXADO' && st !== 'DESATIVADO'
  }

  // Mesma lógica usada no Boletim de Pneus pra separar frota pesada (caminhões) de leve
  // (carros) a partir da categoria cadastrada no equipamento.
  const isEquipamentoPesado = (eq: any) => {
    if (!eq) return false
    const cat = String(eq.categoria || 'PESADA').toUpperCase().trim()
    return cat === 'PESADA' || cat === 'FROTA PESADA' || cat.includes('PESADA')
  }

  const isEquipamentoLeve = (eq: any) => {
    if (!eq) return false
    const cat = String(eq.categoria || '').toUpperCase().trim()
    return cat === 'LEVE' || cat === 'FROTA LEVE' || cat.includes('LEVE')
  }

  // Tipo de frota de uma lavagem já lançada: usa o que foi escolhido no lançamento
  // (tipo_frota) e, se faltar (registro antigo), cai pra categoria atual do equipamento.
  const tipoFrotaDaLavagem = (l: any): 'pesado' | 'leve' => {
    if (l.tipo_frota === 'leve' || l.tipo_frota === 'pesado') return l.tipo_frota
    const eq = equipamentos.find(e => e.placa === l.placa)
    return isEquipamentoLeve(eq) ? 'leve' : 'pesado'
  }

  const areaOptions = useMemo(() => {
    const s = new Set<string>()
    // Malha Viária deixou de existir como módulo/área.
    equipamentos.forEach(e => { if (e.area && !/^MALHA VI[AÁ]RIA$/i.test(String(e.area).trim())) s.add(e.area) })
    return Array.from(s).sort()
  }, [equipamentos])

  // Modal State
  const [modalData, setModalData] = useState<any>(BLANK_MODAL_DATA)

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    setLavagens(initialLavagens)
  }, [initialLavagens])

  // ── Registra o callback da ponte nativa do APK (EunamanCamera) para Lavagens ──
  useEffect(() => {
    if (typeof window === "undefined" || !mounted) return;

    (window as any).onEunamanCameraResult = async (jsonStr: string) => {
      try {
        const result = JSON.parse(jsonStr);
        if (result.success && result.dataUrl) {
          const activeField = localStorage.getItem('eunaman_lavagens_active_field');
          if (activeField) {
            const compressed = await compressBase64(result.dataUrl);
            setModalData((prev: any) => ({ ...prev, [activeField]: compressed }));
          }
        } else if (!result.success) {
          console.warn("[EunamanCamera] Erro na ponte nativa:", result.error);
        }
      } catch (e) {
        console.error("[EunamanCamera] Erro ao processar resultado:", e);
      }
    };

    // Recupera foto pendente se a Activity tiver sido recriada pelo Android
    const timer = setTimeout(() => {
      if ((window as any).EunamanCamera && (window as any).EunamanCamera.getPendingPhoto) {
        try {
          const pending = (window as any).EunamanCamera.getPendingPhoto();
          if (pending) {
            (window as any).onEunamanCameraResult(pending);
          }
        } catch (e) {
          console.warn("[EunamanCamera] Erro ao buscar foto pendente:", e);
        }
      }
    }, 500);

    return () => {
      clearTimeout(timer);
      delete (window as any).onEunamanCameraResult;
    };
  }, [mounted]);

  // Pré-carrega html2pdf.js via CDN pra gerar a ficha em PDF
  useEffect(() => {
    if (!(window as any).html2pdf) {
      const script = document.createElement("script");
      script.src = "https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js";
      document.head.appendChild(script);
    }
  }, []);

  const hasRestoredRef = useRef(false);

  // Salvar rascunho do lançamento de lavagem
  useEffect(() => {
    if (!mounted || !hasRestoredRef.current) return;
    try {
      if (isModalOpen) {
        localStorage.setItem('eunaman_lavagens_modal_data', JSON.stringify(modalData));
        localStorage.setItem('eunaman_lavagens_modal_open', 'true');
      } else {
        localStorage.removeItem('eunaman_lavagens_modal_data');
        localStorage.setItem('eunaman_lavagens_modal_open', 'false');
        localStorage.removeItem('eunaman_lavagens_active_field');
      }
    } catch (e) {
      console.error("Erro ao salvar rascunho de lavagem:", e);
    }
  }, [modalData, isModalOpen, mounted]);

  // Restaurar rascunho do lançamento de lavagem ao montar
  useEffect(() => {
    if (typeof window === "undefined" || !mounted) return;
    try {
      const modalOpen = localStorage.getItem('eunaman_lavagens_modal_open');
      const draft = localStorage.getItem('eunaman_lavagens_modal_data');
      if (modalOpen === 'true' && draft) {
        const parsed = JSON.parse(draft);
        if (parsed && typeof parsed === 'object') {
          setModalData(parsed);
          setIsModalOpen(true);
        }
      }
    } catch (e) {
      console.error("Erro ao restaurar rascunho de lavagem:", e);
    } finally {
      hasRestoredRef.current = true;
    }
  }, [mounted]);

  const days = useMemo(() => {
    const start = startOfMonth(activeDate)
    const end = endOfMonth(activeDate)
    return eachDayOfInterval({ start, end })
  }, [activeDate])

  const filteredLavagens = useMemo(() => {
    return lavagens.filter(l => {
      const matchesSearch = l.placa.toLowerCase().includes(searchTerm.toLowerCase())
      const matchesStatus = filterStatus.length === 0 || filterStatus.includes(l.status)

      let matchesArea = true
      if (filterArea.length > 0) {
        const eq = equipamentos.find(e => e.placa === l.placa)
        matchesArea = !!eq && filterArea.includes(eq.area)
      }

      return matchesSearch && matchesStatus && matchesArea
    })
  }, [lavagens, searchTerm, filterStatus, filterArea, equipamentos])

  const historicoOrdenado = useMemo(() => {
    return [...filteredLavagens].sort((a, b) => {
      if (a.data !== b.data) return b.data.localeCompare(a.data)
      return (b.created_at || '').localeCompare(a.created_at || '')
    })
  }, [filteredLavagens])

  // Meta: 1 lavagem por semana por veículo. Considera as semanas ISO que aparecem no mês
  // selecionado — um veículo "cumpre a meta" se teve pelo menos 1 lavagem "Lavado" em
  // cada uma dessas semanas. Pesados e leves são calculados separadamente (Painel mostra
  // as duas frotas em seções distintas).
  const computePainel = (categoriaFn: (eq: any) => boolean) => {
    const ativos = equipamentos.filter(eq => isEquipamentoAtivo(eq) && categoriaFn(eq))
    const semanasDoMes = Array.from(new Set(days.map(d => getISOWeek(d))))
    const totalSemanas = semanasDoMes.length || 1

    const porPlaca = ativos.map(eq => {
      const semanasCumpridas = new Set<number>()
      lavagens.forEach(l => {
        if (l.placa !== eq.placa || l.status !== 'Lavado') return
        const d = new Date(l.data.includes('T') ? l.data : l.data + 'T12:00:00')
        if (isNaN(d.getTime())) return
        const semana = getISOWeek(d)
        if (semanasDoMes.includes(semana)) semanasCumpridas.add(semana)
      })
      return {
        eq,
        semanasCumpridas: semanasCumpridas.size,
        cumpriuMeta: semanasCumpridas.size >= totalSemanas,
      }
    }).sort((a, b) => {
      if (a.cumpriuMeta !== b.cumpriuMeta) return a.cumpriuMeta ? 1 : -1
      return a.semanasCumpridas - b.semanasCumpridas
    })

    const totalCumprindo = porPlaca.filter(p => p.cumpriuMeta).length
    return { porPlaca, totalSemanas, totalCumprindo, totalAtivos: ativos.length }
  }

  const painelPesados = useMemo(() => computePainel(isEquipamentoPesado), [equipamentos, lavagens, days])
  const painelLeves = useMemo(() => computePainel(isEquipamentoLeve), [equipamentos, lavagens, days])

  const getStatus = (placa: string, date: Date) => {
    const lavagem = lavagens.find(l => {
      if (!l.data) return false;
      const d = new Date(l.data.includes('T') ? l.data : l.data + 'T12:00:00');
      return l.placa === placa && !isNaN(d.getTime()) && isSameDay(d, date);
    });
    return lavagem
  }

  // tipoFrota vem de qual calendário a célula foi clicada (Pesados ou Leves) — já sabendo
  // a categoria do equipamento, não precisa perguntar de novo.
  const handleOpenModal = (placa: string, date: Date, tipoFrota: 'pesado' | 'leve') => {
    setSavedRecord(null)
    setShowModalPreview(false)
    const existing = getStatus(placa, date)
    if (existing) {
      setModalData({
        ...BLANK_MODAL_DATA,
        ...existing,
        horimetro: String(existing.horimetro || ''),
        km: String(existing.km || ''),
        itens_lavados: existing.itens_lavados || [],
        tipo_frota: (existing as any).tipo_frota || tipoFrota
      })
      // As fotos/assinatura saíram da sincronização em massa (ver lib/offline-sync.ts) pra
      // não estourar a cota de saída do Supabase — busca elas à parte agora que o usuário
      // abriu esse lançamento específico. Salvar não apaga o que já está salvo se isso
      // falhar (ver saveLavagem, que só inclui o campo no upsert quando ele vem preenchido).
      getLavagemImagens(existing.id).then(res => {
        if (res?.data) {
          setModalData((prev: any) => (prev.id === existing.id ? { ...prev, ...res.data } : prev))
        }
      }).catch(() => {})
    } else {
      setModalData({ ...BLANK_MODAL_DATA, placa, data: format(date, 'yyyy-MM-dd'), tipo_frota: tipoFrota })
    }
    setIsModalOpen(true)
  }

  // Abre o lançamento em branco a partir do card "Registrar" do menu — sem placa/dia
  // pré-selecionados (esses continuam vindo prontos ao clicar numa célula do Calendário).
  const handleOpenModalBlank = () => {
    setSavedRecord(null)
    setShowModalPreview(false)
    setModalData({ ...BLANK_MODAL_DATA })
    setIsModalOpen(true)
  }

  const closeModal = () => {
    setIsModalOpen(false)
    setSavedRecord(null)
    setShowModalPreview(false)
  }

  // Escolha feita na primeira tela do lançamento (Caminhão x Carro) — define o formulário,
  // o checklist e a lista de placas mostrados em seguida.
  const selecionarTipoFrota = (tipo: 'pesado' | 'leve') => {
    setModalData((prev: any) => ({ ...prev, tipo_frota: tipo }))
  }

  const toggleItemLavado = (item: string) => {
    setModalData((prev: any) => {
      const atual: string[] = prev.itens_lavados || []
      const proximo = atual.includes(item) ? atual.filter(i => i !== item) : [...atual, item]
      return { ...prev, itens_lavados: proximo }
    })
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    // Gera um UUID de verdade já no cliente (não um "temp_..." qualquer) — o Postgres
    // rejeita esse id na hora de salvar (coluna é uuid), e mesmo que aceitasse, o servidor
    // não teria como saber se é uma criação nova ou uma atualização.
    const id = modalData.id || (typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`)
    const dataToSave = {
      ...modalData,
      id,
      horimetro: Number(modalData.horimetro || 0),
      km: Number(modalData.km || 0),
      status: !modalData.lavagem_realizada
        ? 'Não realizado'
        : ((!modalData.km || (modalData.tipo_frota !== 'leve' && !modalData.horimetro)) ? 'Pendente' : 'Lavado')
    }

    // "Colaborador" (quem lavou) não é mais escolhido manualmente — é sempre quem está
    // logado fazendo o lançamento. Aqui é só o valor otimista mostrado localmente (offline
    // ou antes da resposta do servidor); a fonte de verdade é sempre calculada no servidor.
    const nomeLocal = (profile as any)?.full_name || null

    if (isOnline) {
      const formData = new FormData()
      Object.entries(dataToSave).forEach(([key, value]) => {
        if (key === 'itens_lavados') {
          formData.append(key, JSON.stringify(value || []))
        } else {
          formData.append(key, String(value))
        }
      })
      const res = await saveLavagem(formData)
      if (res.success) {
        const saved = (res as any).data || { ...dataToSave, colaborador: nomeLocal, registrado_por_nome: nomeLocal }
        await localDb.put("lavagens", saved)
        window.dispatchEvent(new CustomEvent("offline-db-updated-lavagens"))
        setSavedRecord(saved)
      } else {
        alert('Erro ao salvar: ' + res.error)
      }
    } else {
      const localData = { ...dataToSave, colaborador: nomeLocal, registrado_por_nome: nomeLocal, _isPendingSync: true }
      await localDb.put("lavagens", localData)
      const formDataObj: Record<string, any> = {}
      Object.entries(dataToSave).forEach(([key, value]) => {
        formDataObj[key] = key === 'itens_lavados' ? JSON.stringify(value || []) : value
      })
      await localDb.addToQueue("lavagem", modalData.id ? "update" : "create", formDataObj)
      window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"))
      window.dispatchEvent(new CustomEvent("offline-db-updated-lavagens"))
      setSavedRecord(localData)
    }
  }

  const handleCapture = (field: string) => {
    if (typeof window !== "undefined") {
      localStorage.setItem('eunaman_lavagens_active_field', field);
      localStorage.setItem('eunaman_lavagens_modal_data', JSON.stringify(modalData));
      localStorage.setItem('eunaman_lavagens_modal_open', 'true');
      if ((window as any).EunamanCamera && (window as any).EunamanCamera.openCamera) {
        try {
          (window as any).EunamanCamera.openCamera();
        } catch (e) {
          console.error("Erro ao chamar openCamera nativo:", e);
        }
      } else {
        alert("Câmera nativa disponível apenas no aplicativo APK.");
      }
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>, field: string) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = async (event) => {
      const base64 = event.target?.result as string;
      const compressed = await compressBase64(base64);
      setModalData((prev: any) => ({ ...prev, [field]: compressed }));
    };
  };

  const handleDeleteLavagem = async (lavagem: Lavagem) => {
    if (!confirm('Tem certeza que deseja excluir?')) return;
    if (isOnline) {
      await deleteLavagem(lavagem.id)
      await localDb.delete("lavagens", lavagem.id)
      window.dispatchEvent(new CustomEvent("offline-db-updated-lavagens"))
    } else {
      await localDb.delete("lavagens", lavagem.id)
      await localDb.addToQueue("lavagem", "delete", { id: lavagem.id })
      window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"))
      window.dispatchEvent(new CustomEvent("offline-db-updated-lavagens"))
      alert("✅ Registro excluído localmente! Será sincronizado quando você estiver online.")
    }
  }

  const dayNames = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB']

  const mostraNav = tab === 'calendario-pesados' || tab === 'calendario-leves' || tab === 'galeria' || tab === 'historico' || tab === 'painel'
  const mostraFiltros = tab === 'calendario-pesados' || tab === 'calendario-leves' || tab === 'galeria' || tab === 'historico'

  return (
    <div className="flex flex-col h-full bg-transparent text-zinc-900 dark:text-zinc-100 overflow-hidden font-sans">
      {/* Header */}
      <header className="p-4 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3 bg-white/70 dark:bg-zinc-950/70 backdrop-blur-md shrink-0">
        <h1 className="text-xl font-black tracking-tighter flex items-center gap-2 text-zinc-900 dark:text-white">
          <span className="p-2 bg-blue-600 rounded-lg text-white"><Droplets size={20} /></span>
          CONTROLE DE LAVAGENS
        </h1>

        {tab !== 'menu' && (
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => setTab('menu')}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs font-black text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <ArrowLeft size={15} /> Voltar
            </button>

            {mostraFiltros && (
              <button
                onClick={() => setShowFiltros(v => !v)}
                className={cn(
                  "flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs font-black uppercase tracking-widest transition-colors",
                  showFiltros
                    ? "bg-blue-500/10 border-blue-500/30 text-blue-600 dark:text-blue-400"
                    : "bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
                )}
              >
                <Filter size={15} /> Filtros
                <ChevronDown size={14} className={cn("transition-transform", showFiltros && "rotate-180")} />
              </button>
            )}

            {mostraNav && (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setActiveDate(subMonths(activeDate, 1))}
                  className="p-2.5 hover:bg-zinc-100 dark:hover:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 transition-colors"
                >
                  <ChevronLeft size={18} />
                </button>
                <div className="text-sm font-bold min-w-[140px] text-center uppercase tracking-widest bg-white/80 dark:bg-zinc-900 px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800">
                  {format(activeDate, 'MMMM yyyy', { locale: ptBR })}
                </div>
                <button
                  onClick={() => setActiveDate(addMonths(activeDate, 1))}
                  className="p-2.5 hover:bg-zinc-100 dark:hover:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 transition-colors"
                >
                  <ChevronRight size={18} />
                </button>
              </div>
            )}
          </div>
        )}
      </header>

      {/* ─── MENU DE CARDS (TELA INICIAL) ─── */}
      {tab === 'menu' && (
        <main className="flex-1 overflow-auto p-4 custom-scrollbar">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 max-w-5xl mx-auto">
            <button
              onClick={handleOpenModalBlank}
              className="flex flex-col items-start gap-3 p-6 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-sm hover:shadow-md hover:border-blue-300 dark:hover:border-blue-800 transition-all text-left"
            >
              <div className="p-3 bg-blue-600 text-white rounded-xl shadow-md">
                <Plus size={22} />
              </div>
              <div>
                <h3 className="text-sm font-black uppercase tracking-tight text-zinc-800 dark:text-zinc-100">Registrar</h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">Lançar uma nova lavagem</p>
              </div>
            </button>

            <button
              onClick={() => setTab('painel')}
              className="flex flex-col items-start gap-3 p-6 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-sm hover:shadow-md hover:border-blue-300 dark:hover:border-blue-800 transition-all text-left"
            >
              <div className="p-3 bg-blue-600 text-white rounded-xl shadow-md">
                <Target size={22} />
              </div>
              <div>
                <h3 className="text-sm font-black uppercase tracking-tight text-zinc-800 dark:text-zinc-100">Painel</h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">Meta de 1 lavagem por semana — pesados e leves</p>
              </div>
            </button>

            <button
              onClick={() => setTab('calendario-pesados')}
              className="flex flex-col items-start gap-3 p-6 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-sm hover:shadow-md hover:border-blue-300 dark:hover:border-blue-800 transition-all text-left"
            >
              <div className="p-3 bg-zinc-700 text-white rounded-xl shadow-md text-lg leading-none">🚛</div>
              <div>
                <h3 className="text-sm font-black uppercase tracking-tight text-zinc-800 dark:text-zinc-100">Calendário Pesados</h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">Em que dia cada caminhão foi lavado no mês</p>
              </div>
            </button>

            <button
              onClick={() => setTab('calendario-leves')}
              className="flex flex-col items-start gap-3 p-6 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-sm hover:shadow-md hover:border-blue-300 dark:hover:border-blue-800 transition-all text-left"
            >
              <div className="p-3 bg-zinc-700 text-white rounded-xl shadow-md text-lg leading-none">🚗</div>
              <div>
                <h3 className="text-sm font-black uppercase tracking-tight text-zinc-800 dark:text-zinc-100">Calendário Leves</h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">Em que dia cada carro foi lavado no mês</p>
              </div>
            </button>

            <button
              onClick={() => setTab('galeria')}
              className="flex flex-col items-start gap-3 p-6 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-sm hover:shadow-md hover:border-blue-300 dark:hover:border-blue-800 transition-all text-left"
            >
              <div className="p-3 bg-zinc-700 text-white rounded-xl shadow-md">
                <Grid size={22} />
              </div>
              <div>
                <h3 className="text-sm font-black uppercase tracking-tight text-zinc-800 dark:text-zinc-100">Galeria</h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">Fotos dos caminhões lavados</p>
              </div>
            </button>

            <button
              onClick={() => setTab('historico')}
              className="flex flex-col items-start gap-3 p-6 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-sm hover:shadow-md hover:border-blue-300 dark:hover:border-blue-800 transition-all text-left"
            >
              <div className="p-3 bg-zinc-700 text-white rounded-xl shadow-md">
                <ClipboardList size={22} />
              </div>
              <div>
                <h3 className="text-sm font-black uppercase tracking-tight text-zinc-800 dark:text-zinc-100">Histórico</h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">Lista de lançamentos e fichas</p>
              </div>
            </button>
          </div>
        </main>
      )}

      {tab !== 'menu' && (
        <>
          {mostraFiltros && showFiltros && (
            <div className="px-4 pt-4 flex flex-wrap items-center gap-3 shrink-0">
              <div className="relative group">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500 group-focus-within:text-blue-500 transition-colors" size={16} />
                <input
                  type="text"
                  placeholder="Filtrar por placa..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl pl-10 pr-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all w-48 text-zinc-900 dark:text-white"
                />
              </div>

              <CheckboxMultiSelect
                values={filterArea}
                onChange={setFilterArea}
                options={areaOptions.map(a => ({ value: a, label: a.toUpperCase() }))}
                placeholder="TODAS AS ÁREAS"
              />

              {(tab === 'galeria' || tab === 'historico') && (
                <CheckboxMultiSelect
                  values={filterStatus}
                  onChange={setFilterStatus}
                  options={[
                    { value: 'Lavado', label: 'LAVADO' },
                    { value: 'Pendente', label: 'PENDENTE' },
                    { value: 'Não realizado', label: 'NÃO REALIZADO' },
                  ]}
                  placeholder="TODOS STATUS"
                />
              )}
            </div>
          )}

          {/* Main Content */}
          <main className="flex-1 overflow-auto p-4 custom-scrollbar">
            {tab === 'painel' && (
              <div className="space-y-6">
                <div className="flex bg-zinc-100 dark:bg-zinc-900 rounded-xl p-1 border border-zinc-200 dark:border-zinc-800 w-fit">
                  <button
                    onClick={() => setPainelVista('pesada')}
                    className={cn("px-4 py-2 text-xs font-black rounded-lg transition-all flex items-center gap-2", painelVista === 'pesada' ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-white")}
                  >
                    🚛 Frota Pesada
                  </button>
                  <button
                    onClick={() => setPainelVista('leve')}
                    className={cn("px-4 py-2 text-xs font-black rounded-lg transition-all flex items-center gap-2", painelVista === 'leve' ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-white")}
                  >
                    🚗 Frota Leve
                  </button>
                </div>
                {painelVista === 'pesada' ? (
                  <PainelSecao titulo="Frota Pesada" emoji="🚛" data={painelPesados} mesLabel={format(activeDate, 'MMMM yyyy', { locale: ptBR })} />
                ) : (
                  <PainelSecao titulo="Frota Leve" emoji="🚗" data={painelLeves} mesLabel={format(activeDate, 'MMMM yyyy', { locale: ptBR })} />
                )}
              </div>
            )}

            {(tab === 'calendario-pesados' || tab === 'calendario-leves') && (
              <div>
                <div className="mb-3 flex items-center gap-2 text-sm font-black uppercase tracking-widest text-zinc-600 dark:text-zinc-300">
                  <span>{tab === 'calendario-pesados' ? '🚛' : '🚗'}</span>
                  {tab === 'calendario-pesados' ? 'Frota Pesada' : 'Frota Leve'}
                </div>
                <div className="bg-white/80 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800 rounded-2xl overflow-hidden shadow-2xl">
                  <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-300px)] custom-scrollbar">
                    <table className="w-full border-collapse">
                      <thead className="sticky top-0 z-20">
                        <tr className="bg-zinc-100/90 dark:bg-zinc-900/90 backdrop-blur-md">
                          <th className="p-3 text-left text-[10px] font-black text-zinc-600 dark:text-zinc-500 uppercase tracking-widest border-b border-zinc-200 dark:border-zinc-800 border-r min-w-[120px] sticky left-0 z-30 bg-zinc-100 dark:bg-zinc-900">
                            PLACAS
                          </th>
                          {days.map(day => (
                            <th key={day.toString()} className="p-2 text-center border-b border-zinc-200 dark:border-zinc-800 border-r min-w-[50px]">
                              <div className="text-[10px] font-bold text-zinc-600 dark:text-zinc-500">{dayNames[getDay(day)]}</div>
                              <div className="text-sm font-black text-zinc-900 dark:text-white">{format(day, 'dd')}</div>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {equipamentos.filter(e => {
                          const matchesSearch = e.placa.toLowerCase().includes(searchTerm.toLowerCase())
                          const matchesArea = filterArea.length === 0 || filterArea.includes(e.area)
                          const matchesCategoria = tab === 'calendario-pesados' ? isEquipamentoPesado(e) : isEquipamentoLeve(e)
                          return matchesSearch && matchesArea && matchesCategoria && isEquipamentoAtivo(e)
                        }).map(eq => (
                          <tr key={eq.placa} className="hover:bg-zinc-100/50 dark:hover:bg-zinc-800/30 transition-colors group">
                            <td className="p-3 border-b border-r border-zinc-200 dark:border-zinc-800 font-bold text-sm sticky left-0 z-10 bg-white dark:bg-zinc-950 group-hover:bg-zinc-50 dark:group-hover:bg-zinc-900 text-zinc-800 dark:text-zinc-300 transition-colors">
                              <div className="flex flex-col">
                                <span className="text-blue-500">{eq.placa}</span>
                                <span className="text-[10px] text-zinc-500 font-normal">{eq.modulo}</span>
                              </div>
                            </td>
                            {days.map(day => {
                              const lavagem = getStatus(eq.placa, day)
                              return (
                                <td
                                  key={day.toString()}
                                  className="p-1 border-b border-r border-zinc-200 dark:border-zinc-800 text-center cursor-pointer group/cell"
                                  onClick={() => handleOpenModal(eq.placa, day, tab === 'calendario-pesados' ? 'pesado' : 'leve')}
                                >
                                  <div className={cn(
                                    "w-8 h-8 mx-auto rounded-lg flex items-center justify-center transition-all transform group-hover/cell:scale-110 relative",
                                    lavagem ? STATUS_COLORS[lavagem.status as keyof typeof STATUS_COLORS] : STATUS_COLORS.default
                                  )}>
                                    {lavagem?.status === 'Lavado' && <Check size={14} className="text-white font-bold" />}
                                    {lavagem?.status === 'Pendente' && <AlertCircle size={14} className="text-white" />}
                                    {lavagem?.status === 'Não realizado' && <X size={14} className="text-white" />}
                                    {lavagem && (lavagem as any)._isPendingSync && (
                                      <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-500 border border-white flex items-center justify-center animate-pulse" title="Lançamento offline pendente de sincronização"></span>
                                    )}
                                  </div>
                                </td>
                              )
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {tab === 'galeria' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-6">
                {filteredLavagens.map(l => (
                  <div
                    key={l.id}
                    className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl overflow-hidden hover:border-blue-500/50 transition-all cursor-pointer group shadow-lg"
                    onClick={() => { setSelectedLavagem(l); setIsPanelOpen(true); }}
                  >
                    <div className="aspect-video bg-zinc-100 dark:bg-zinc-800 relative overflow-hidden">
                      {l.imagem_1_url ? (
                        <img src={l.imagem_1_url} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center text-zinc-500 dark:text-zinc-400 bg-zinc-100 dark:bg-zinc-800">
                          <Camera size={32} strokeWidth={1} />
                          <span className="text-[10px] uppercase font-bold mt-2">Sem Evidência</span>
                        </div>
                      )}
                      <div className="absolute top-2 left-2 flex gap-1">
                        <span className={cn("px-2 py-1 text-[9px] font-black uppercase rounded-md text-white shadow-lg", STATUS_COLORS[l.status as keyof typeof STATUS_COLORS])}>
                          {l.status}
                        </span>
                        {l.validated_at && (
                          <span className="px-2 py-1 text-[9px] font-black uppercase rounded-md bg-blue-600 text-white shadow-lg">
                            VALIDADO
                          </span>
                        )}
                        {(l as any)._isPendingSync && (
                          <span className="px-2 py-1 text-[9px] font-black uppercase rounded-md bg-amber-500 text-white shadow-lg flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                            OFFLINE
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="p-4 space-y-3">
                      <div className="flex justify-between items-start">
                        <div>
                          <h3 className="font-black text-lg text-zinc-900 dark:text-white leading-none">{l.placa}</h3>
                          <p className="text-[10px] text-zinc-500 uppercase font-bold mt-1 tracking-wider">{safeFormatDate(l.data, "dd 'de' MMMM", { locale: ptBR })}</p>
                        </div>
                        <button className="p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg text-zinc-500">
                          <MoreVertical size={16} />
                        </button>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 bg-zinc-50 dark:bg-zinc-900/50 p-2 rounded-lg border border-zinc-100 dark:border-zinc-800/50">
                        <div className="w-6 h-6 rounded-full bg-blue-500/20 flex items-center justify-center text-blue-600 dark:text-blue-400 font-bold">
                          {l.colaborador?.charAt(0) || '?'}
                        </div>
                        <span className="truncate flex-1">{l.colaborador || 'Não informado'}</span>
                      </div>
                    </div>
                  </div>
                ))}
                {filteredLavagens.length === 0 && (
                  <div className="col-span-full text-center text-zinc-400 text-xs font-bold uppercase tracking-widest py-16">
                    Nenhuma lavagem encontrada.
                  </div>
                )}
              </div>
            )}

            {tab === 'historico' && (
              <div className="bg-white dark:bg-zinc-950 rounded-3xl border border-zinc-200 dark:border-zinc-800 shadow-sm overflow-hidden">
                <div className="overflow-x-auto min-h-[300px]">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-100 dark:border-zinc-800">
                      <tr>
                        <th className="px-6 py-4 font-black uppercase text-zinc-400">Placa</th>
                        <th className="px-4 py-4 font-black uppercase text-zinc-400 text-center">Tipo</th>
                        <th className="px-4 py-4 font-black uppercase text-zinc-400">Data</th>
                        <th className="px-4 py-4 font-black uppercase text-zinc-400 text-center">Km</th>
                        <th className="px-4 py-4 font-black uppercase text-zinc-400 text-center">Horímetro</th>
                        <th className="px-4 py-4 font-black uppercase text-zinc-400">Lançado por</th>
                        <th className="px-4 py-4 font-black uppercase text-zinc-400 text-center">Itens</th>
                        <th className="px-4 py-4 font-black uppercase text-zinc-400 text-center">Status</th>
                        <th className="px-4 py-4 font-black uppercase text-zinc-400 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-50 dark:divide-zinc-900 font-bold">
                      {historicoOrdenado.map(l => (
                        <tr key={l.id} className="hover:bg-zinc-50/80 dark:hover:bg-zinc-900/50 transition-colors group">
                          <td className="px-6 py-4 text-zinc-900 dark:text-zinc-100 text-sm font-black">
                            <span
                              onClick={() => { setSelectedLavagem(l); setIsPanelOpen(true); }}
                              className="hover:text-blue-500 dark:hover:text-blue-400 hover:underline cursor-pointer transition-colors"
                            >
                              {l.placa}
                            </span>
                            {(l as any)._isPendingSync && (
                              <span className="ml-2 inline-flex text-[9px] text-amber-500 font-bold" title="Salvo offline">(Offline)</span>
                            )}
                          </td>
                          <td className="px-4 py-4 text-center text-lg">{tipoFrotaDaLavagem(l) === 'leve' ? '🚗' : '🚛'}</td>
                          <td className="px-4 py-4 text-zinc-500">{safeFormatDate(l.data, 'dd/MM/yyyy')}</td>
                          <td className="px-4 py-4 text-center text-blue-600">{l.km || '-'}</td>
                          <td className="px-4 py-4 text-center text-zinc-500">{l.horimetro || '-'}</td>
                          <td className="px-4 py-4 text-zinc-500 dark:text-zinc-400">
                            {(l as any).registrado_por_nome || l.colaborador || <span className="italic text-zinc-300 dark:text-zinc-700">—</span>}
                          </td>
                          <td className="px-4 py-4 text-center text-zinc-500">{(l.itens_lavados || []).length}</td>
                          <td className="px-4 py-4 text-center">
                            <span className={cn("px-2.5 py-1 rounded-full text-[9px] font-black tracking-widest text-white", STATUS_COLORS[l.status as keyof typeof STATUS_COLORS])}>
                              {l.status}
                            </span>
                          </td>
                          <td className="px-4 py-4 text-right">
                            <div className="flex justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                              <button onClick={() => setPreviewLavagem(l)} className="p-2 text-zinc-400 hover:text-blue-500" title="Ver Ficha"><Eye size={16} /></button>
                              <button onClick={() => gerarFichaLavagemPDF(l as any)} className="p-2 text-zinc-400 hover:text-blue-500" title="Baixar PDF"><Download size={16} /></button>
                              <button onClick={() => handleDeleteLavagem(l)} className="p-2 text-zinc-400 hover:text-red-500" title="Excluir"><Trash2 size={16} /></button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {historicoOrdenado.length === 0 && (
                        <tr>
                          <td colSpan={9} className="px-6 py-10 text-center text-zinc-400 text-xs font-bold uppercase tracking-widest">
                            Nenhuma lavagem encontrada.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </main>
        </>
      )}

      {/* Modal Lançamento */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/80 backdrop-blur-md" onClick={closeModal} />
          <div className="relative bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-3xl w-full max-w-2xl shadow-2xl overflow-hidden">
            {savedRecord ? (
              <div className="p-8 flex flex-col items-center justify-center text-center gap-4">
                <div className="p-4 bg-emerald-100 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-400 rounded-full shadow-inner">
                  <CheckCircle2 size={40} />
                </div>
                <div className="space-y-1">
                  <h3 className="text-lg font-bold tracking-tight text-zinc-900 dark:text-white">Lavagem registrada com sucesso!</h3>
                  <p className="text-sm text-zinc-500 dark:text-zinc-400 font-medium">
                    Placa <span className="font-bold text-zinc-700 dark:text-zinc-300">{savedRecord.placa}</span> · Lançado por{' '}
                    <span className="font-bold text-zinc-700 dark:text-zinc-300">{savedRecord.registrado_por_nome || savedRecord.colaborador || 'Você'}</span>
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setShowModalPreview(true)}
                    className="flex items-center gap-2 px-6 py-3 text-sm font-bold text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-900 rounded-xl transition-all"
                  >
                    <Eye size={18} />
                    Ver Ficha
                  </button>
                  <button
                    onClick={() => gerarFichaLavagemPDF(savedRecord)}
                    className="flex items-center gap-2 px-6 py-3 text-sm font-bold bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-lg shadow-blue-600/20 transition-all"
                  >
                    <FileDown size={18} />
                    Baixar PDF
                  </button>
                  <button
                    onClick={() => gerarFichaLavagemPDF(savedRecord, 'share')}
                    className="flex items-center gap-2 px-6 py-3 text-sm font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-lg shadow-emerald-600/20 transition-all"
                  >
                    <Share2 size={18} />
                    Compartilhar
                  </button>
                </div>
                <button
                  onClick={closeModal}
                  className="mt-2 px-8 py-2.5 text-sm font-bold bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 rounded-xl transition-all"
                >
                  Fechar
                </button>
              </div>
            ) : !modalData.tipo_frota ? (
              <div className="p-8 flex flex-col items-center text-center gap-6">
                <div>
                  <h2 className="text-xl font-black text-zinc-900 dark:text-white tracking-tight flex items-center justify-center gap-2">
                    <span className="p-1.5 bg-blue-600 rounded-md text-white"><Droplets size={16} /></span>
                    LANÇAR LAVAGEM
                  </h2>
                  <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-3">Qual tipo de veículo foi lavado?</p>
                </div>
                <div className="grid grid-cols-2 gap-4 w-full max-w-sm">
                  <button
                    type="button"
                    onClick={() => selecionarTipoFrota('pesado')}
                    className="flex flex-col items-center gap-2 p-6 rounded-2xl border-2 border-zinc-200 dark:border-zinc-800 hover:border-blue-500 hover:bg-blue-50 dark:hover:bg-blue-950/20 transition-all"
                  >
                    <span className="text-4xl">🚛</span>
                    <span className="text-sm font-black uppercase text-zinc-800 dark:text-zinc-100">Caminhão</span>
                    <span className="text-[10px] text-zinc-400 uppercase tracking-wide font-bold">Frota Pesada</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => selecionarTipoFrota('leve')}
                    className="flex flex-col items-center gap-2 p-6 rounded-2xl border-2 border-zinc-200 dark:border-zinc-800 hover:border-blue-500 hover:bg-blue-50 dark:hover:bg-blue-950/20 transition-all"
                  >
                    <span className="text-4xl">🚗</span>
                    <span className="text-sm font-black uppercase text-zinc-800 dark:text-zinc-100">Carro</span>
                    <span className="text-[10px] text-zinc-400 uppercase tracking-wide font-bold">Frota Leve</span>
                  </button>
                </div>
                <button type="button" onClick={closeModal} className="text-xs font-bold text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300">
                  Cancelar
                </button>
              </div>
            ) : (
            <form onSubmit={handleSave}>
              <div className="p-6 border-b border-zinc-200 dark:border-zinc-800 flex justify-between items-center bg-zinc-50 dark:bg-zinc-900/50">
                <div>
                  <h2 className="text-xl font-black text-zinc-900 dark:text-white tracking-tight flex items-center gap-2">
                    <span className="p-1.5 bg-blue-600 rounded-md text-white"><Droplets size={16} /></span>
                    LANÇAR LAVAGEM
                    <span className="text-base">{modalData.tipo_frota === 'leve' ? '🚗' : '🚛'}</span>
                  </h2>
                  <p className="text-xs text-zinc-500 font-bold mt-1 uppercase tracking-widest">
                    Lançado por: <span className="text-blue-500">{(profile as any)?.full_name || '...'}</span>
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setModalData((prev: any) => ({ ...prev, tipo_frota: '' }))}
                    className="text-[10px] font-black text-blue-500 hover:underline uppercase tracking-widest"
                  >
                    Trocar tipo
                  </button>
                  <button type="button" onClick={closeModal} className="p-2 hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-xl text-zinc-500 transition-colors">
                    <X size={20} />
                  </button>
                </div>
              </div>

              <div className="p-6 grid grid-cols-2 gap-4 max-h-[70vh] overflow-y-auto custom-scrollbar">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-zinc-500 uppercase tracking-wider">Placa *</label>
                  <SearchableSelect
                    options={equipamentos
                      .filter(eq => isEquipamentoAtivo(eq) && (modalData.tipo_frota === 'leve' ? isEquipamentoLeve(eq) : isEquipamentoPesado(eq)))
                      .map(eq => ({ value: eq.placa, label: eq.placa }))}
                    value={modalData.placa}
                    onChange={val => setModalData((prev: any) => ({ ...prev, placa: val }))}
                    placeholder="Selecione"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-black text-zinc-500 uppercase tracking-wider">Data *</label>
                  <input
                    type="date"
                    required
                    value={modalData.data}
                    onChange={e => setModalData({ ...modalData, data: e.target.value })}
                    className="w-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-blue-500/20 outline-none text-zinc-900 dark:text-white"
                  />
                </div>

                {modalData.tipo_frota !== 'leve' && (
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-zinc-500 uppercase tracking-wider">Horímetro</label>
                    <input
                      type="number"
                      step="0.1"
                      value={modalData.horimetro}
                      onChange={e => setModalData({...modalData, horimetro: e.target.value})}
                      className="w-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-blue-500/20 outline-none text-zinc-900 dark:text-white"
                    />
                  </div>
                )}

                <div className={cn("space-y-1", modalData.tipo_frota === 'leve' && 'col-span-2')}>
                  <label className="text-[10px] font-black text-zinc-500 uppercase tracking-wider">KM</label>
                  <input
                    type="number"
                    value={modalData.km}
                    onChange={e => setModalData({...modalData, km: e.target.value})}
                    className="w-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-blue-500/20 outline-none text-zinc-900 dark:text-white"
                  />
                </div>

                <div className="col-span-2 flex items-center gap-4 py-2">
                  <span className="text-[10px] font-black text-zinc-500 uppercase tracking-wider">Lavagem Realizada?</span>
                  <div className="flex bg-zinc-100 dark:bg-zinc-900 rounded-xl p-1 border border-zinc-200 dark:border-zinc-800">
                    <button
                      type="button"
                      onClick={() => setModalData({...modalData, lavagem_realizada: true})}
                      className={cn("px-4 py-1.5 text-xs font-bold rounded-lg transition-all", modalData.lavagem_realizada ? "bg-emerald-600 text-white shadow-sm" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300")}
                    >
                      SIM
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalData({...modalData, lavagem_realizada: false})}
                      className={cn("px-4 py-1.5 text-xs font-bold rounded-lg transition-all", !modalData.lavagem_realizada ? "bg-red-600 text-white shadow-sm" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300")}
                    >
                      NÃO
                    </button>
                  </div>
                </div>

                <div className="col-span-2 space-y-2">
                  <label className="text-[10px] font-black text-zinc-500 uppercase tracking-wider">O que foi lavado?</label>
                  <div className="flex flex-wrap gap-2">
                    {(modalData.tipo_frota === 'leve' ? ITENS_LAVAGEM_LEVE : ITENS_LAVAGEM_PESADO).map(item => {
                      const marcado = (modalData.itens_lavados || []).includes(item)
                      return (
                        <button
                          type="button"
                          key={item}
                          onClick={() => toggleItemLavado(item)}
                          className={cn(
                            "flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-all",
                            marcado
                              ? "bg-blue-600 border-blue-600 text-white shadow-sm"
                              : "bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:border-blue-300"
                          )}
                        >
                          {marcado && <Check size={12} />}
                          {item}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="col-span-2 space-y-1">
                  <label className="text-[10px] font-black text-zinc-500 uppercase tracking-wider">Observações</label>
                  <textarea
                    rows={2}
                    value={modalData.observacoes}
                    onChange={e => setModalData({...modalData, observacoes: e.target.value})}
                    className="w-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-blue-500/20 outline-none resize-none text-zinc-900 dark:text-white"
                  />
                </div>

                {/* File Uploads — carro leve tem só 2 fotos (externa/interna); caminhão
                    mantém a foto do horímetro + 3 fotos gerais. */}
                <div className="col-span-2 pt-4 border-t border-zinc-200 dark:border-zinc-800 grid grid-cols-2 md:grid-cols-4 gap-3">
                  {modalData.tipo_frota === 'leve' ? (
                    <>
                      <UploadBox
                        label="Foto Externa"
                        field="imagem_1_url"
                        url={modalData.imagem_1_url}
                        onCapture={handleCapture}
                        onFileSelect={handleFileSelect}
                        onClear={(field: string) => setModalData((prev: any) => ({ ...prev, [field]: '' }))}
                      />
                      <UploadBox
                        label="Foto Interna"
                        field="imagem_2_url"
                        url={modalData.imagem_2_url}
                        onCapture={handleCapture}
                        onFileSelect={handleFileSelect}
                        onClear={(field: string) => setModalData((prev: any) => ({ ...prev, [field]: '' }))}
                      />
                    </>
                  ) : (
                    <>
                      <UploadBox
                        label="Horímetro"
                        field="imagem_horimetro_url"
                        url={modalData.imagem_horimetro_url}
                        onCapture={handleCapture}
                        onFileSelect={handleFileSelect}
                        onClear={(field: string) => setModalData((prev: any) => ({ ...prev, [field]: '' }))}
                      />
                      <UploadBox
                        label="Foto 01"
                        field="imagem_1_url"
                        url={modalData.imagem_1_url}
                        onCapture={handleCapture}
                        onFileSelect={handleFileSelect}
                        onClear={(field: string) => setModalData((prev: any) => ({ ...prev, [field]: '' }))}
                      />
                      <UploadBox
                        label="Foto 02"
                        field="imagem_2_url"
                        url={modalData.imagem_2_url}
                        onCapture={handleCapture}
                        onFileSelect={handleFileSelect}
                        onClear={(field: string) => setModalData((prev: any) => ({ ...prev, [field]: '' }))}
                      />
                      <UploadBox
                        label="Foto 03"
                        field="imagem_3_url"
                        url={modalData.imagem_3_url}
                        onCapture={handleCapture}
                        onFileSelect={handleFileSelect}
                        onClear={(field: string) => setModalData((prev: any) => ({ ...prev, [field]: '' }))}
                      />
                    </>
                  )}
                </div>

                <div className="col-span-2 pt-4 border-t border-zinc-200 dark:border-zinc-800">
                  <SignaturePad
                    value={modalData.assinatura_url}
                    onChange={(dataUrl) => setModalData((prev: any) => ({ ...prev, assinatura_url: dataUrl }))}
                  />
                </div>
              </div>

              <div className="p-6 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 flex justify-end gap-3 rounded-b-3xl">
                <button type="button" onClick={closeModal} className="px-6 py-2.5 text-sm font-bold text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors">
                  CANCELAR
                </button>
                <button type="submit" className="px-8 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-black rounded-xl shadow-lg shadow-blue-600/20 transition-all active:scale-95">
                  SALVAR REGISTRO
                </button>
              </div>
            </form>
            )}
          </div>
        </div>
      )}

      {/* Side Panel Detalhes */}
      {isPanelOpen && selectedLavagem && (
        <div className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-white dark:bg-zinc-950 border-l border-zinc-200 dark:border-zinc-800 shadow-2xl flex flex-col animate-slide-in-right">
          <div className="p-6 border-b border-zinc-200 dark:border-zinc-800 flex justify-between items-center bg-zinc-50 dark:bg-zinc-900/30">
            <h2 className="text-xl font-black text-zinc-900 dark:text-white flex items-center gap-2">
              <span className="p-1.5 bg-blue-600 rounded-md text-white"><FileText size={16} /></span>
              DETALHES
              <span className="text-lg" title={tipoFrotaDaLavagem(selectedLavagem) === 'leve' ? 'Frota Leve' : 'Frota Pesada'}>
                {tipoFrotaDaLavagem(selectedLavagem) === 'leve' ? '🚗' : '🚛'}
              </span>
            </h2>
            <button onClick={() => setIsPanelOpen(false)} className="p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-xl text-zinc-500">
              <X size={20} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-8 custom-scrollbar">
            <section className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="p-4 bg-zinc-50 dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800">
                  <p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest mb-1">PLACA</p>
                  <p className="text-xl font-black text-blue-600 dark:text-blue-500">{selectedLavagem.placa}</p>
                </div>
                <div className="p-4 bg-zinc-50 dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800">
                  <p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest mb-1">DATA</p>
                  <p className="text-lg font-black text-zinc-900 dark:text-white">{safeFormatDate(selectedLavagem.data, 'dd/MM/yyyy')}</p>
                </div>
              </div>

              <div className="p-4 bg-zinc-50 dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 space-y-4">
                <div className="flex justify-between items-center">
                  <div>
                    <p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest mb-1">LANÇADO POR</p>
                    <p className="text-sm font-bold text-zinc-900 dark:text-white">{(selectedLavagem as any).registrado_por_nome || selectedLavagem.colaborador || 'Não informado'}</p>
                  </div>
                  <div className="w-10 h-10 rounded-full bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center font-black text-blue-600 dark:text-blue-500">
                    {selectedLavagem.colaborador?.charAt(0) || '?'}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4 pt-4 border-t border-zinc-200 dark:border-zinc-800/50">
                  <div>
                    <p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest mb-1">HORÍMETRO</p>
                    <p className="text-md font-bold text-zinc-800 dark:text-zinc-200">{selectedLavagem.horimetro || '0.0'} h</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest mb-1">KM</p>
                    <p className="text-md font-bold text-zinc-800 dark:text-zinc-200">{selectedLavagem.km || '0'} km</p>
                  </div>
                </div>
              </div>

              {(selectedLavagem.itens_lavados || []).length > 0 && (
                <div className="p-4 bg-zinc-50 dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800">
                  <p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest mb-2">ITENS LAVADOS</p>
                  <div className="flex flex-wrap gap-1.5">
                    {(selectedLavagem.itens_lavados || []).map(item => (
                      <span key={item} className="px-2.5 py-1 bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 rounded-full text-[10px] font-bold">
                        {item}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="p-4 bg-zinc-50 dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800">
                <p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest mb-1">OBSERVAÇÕES</p>
                <p className="text-sm text-zinc-700 dark:text-zinc-400 italic">"{selectedLavagem.observacoes || 'Nenhuma observação informada.'}"</p>
              </div>
            </section>

            <section className="space-y-4">
              <h3 className="text-[10px] font-black text-zinc-500 uppercase tracking-widest flex items-center gap-2">
                <Camera size={14} /> EVIDÊNCIAS FOTOGRÁFICAS
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <ImagePreview url={selectedLavagem.imagem_horimetro_url} label="Horímetro" />
                <ImagePreview url={selectedLavagem.imagem_1_url} label="Foto 01" />
                <ImagePreview url={selectedLavagem.imagem_2_url} label="Foto 02" />
                <ImagePreview url={selectedLavagem.imagem_3_url} label="Foto 03" />
              </div>
            </section>

            {(selectedLavagem as any).assinatura_url && (
              <section className="space-y-2">
                <h3 className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">✍️ ASSINATURA</h3>
                <div className="p-3 bg-white rounded-xl border border-zinc-200 dark:border-zinc-800">
                  <img src={(selectedLavagem as any).assinatura_url} className="w-full h-24 object-contain" />
                </div>
              </section>
            )}
          </div>

          <div className="p-6 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 space-y-3">
            {!selectedLavagem.validated_at && (
              <button
                onClick={async () => {
                  if (confirm('Validar esta lavagem?')) {
                    if (isOnline) {
                      await validarLavagem(selectedLavagem.id)
                      await localDb.put("lavagens", { ...selectedLavagem, validated_at: new Date().toISOString(), status: 'Lavado' })
                      window.dispatchEvent(new CustomEvent("offline-db-updated-lavagens"))
                    } else {
                      const updated = { ...selectedLavagem, validated_at: new Date().toISOString(), status: 'Lavado', _isPendingSync: true }
                      await localDb.put("lavagens", updated)
                      await localDb.addToQueue("lavagem", "validate", { id: selectedLavagem.id })
                      window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"))
                      window.dispatchEvent(new CustomEvent("offline-db-updated-lavagens"))
                      alert("✅ Lavagem validada localmente! Será sincronizada quando você estiver online.")
                    }
                    setIsPanelOpen(false)
                  }
                }}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm rounded-xl flex items-center justify-center gap-2 transition-all shadow-lg shadow-emerald-600/20"
              >
                <CheckCircle2 size={18} /> VALIDAR LAVAGEM
              </button>
            )}
            <div className="grid grid-cols-3 gap-3">
              <button
                onClick={() => setPreviewLavagem(selectedLavagem)}
                className="py-2.5 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-white font-bold text-xs rounded-xl flex items-center justify-center gap-2 border border-zinc-200 dark:border-zinc-700 transition-all"
              >
                <Eye size={14} /> VER FICHA
              </button>
              <button
                onClick={() => gerarFichaLavagemPDF(selectedLavagem as any)}
                className="py-2.5 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-white font-bold text-xs rounded-xl flex items-center justify-center gap-2 border border-zinc-200 dark:border-zinc-700 transition-all"
              >
                <Download size={14} /> PDF
              </button>
              <button
                onClick={async () => {
                  await handleDeleteLavagem(selectedLavagem)
                  setIsPanelOpen(false)
                }}
                className="py-2.5 bg-zinc-100 hover:bg-red-50 dark:bg-zinc-900 dark:hover:bg-red-950 text-red-600 dark:text-red-500 font-bold text-xs rounded-xl flex items-center justify-center gap-2 border border-zinc-200 dark:border-red-900/30 transition-all"
              >
                <Trash2 size={14} /> EXCLUIR
              </button>
            </div>
          </div>

        </div>
      )}

      {showModalPreview && savedRecord && (
        <FichaPreviewModal
          html={gerarHtmlFichaLavagem(savedRecord)}
          onClose={() => setShowModalPreview(false)}
          onDownload={() => gerarFichaLavagemPDF(savedRecord)}
          onShare={() => gerarFichaLavagemPDF(savedRecord, 'share')}
        />
      )}

      {previewLavagem && (
        <FichaPreviewModal
          html={gerarHtmlFichaLavagem(previewLavagem as any)}
          onClose={() => setPreviewLavagem(null)}
          onDownload={() => gerarFichaLavagemPDF(previewLavagem as any)}
          onShare={() => gerarFichaLavagemPDF(previewLavagem as any, 'share')}
        />
      )}
    </div>
  )
}

function PainelSecao({ titulo, emoji, data, mesLabel }: {
  titulo: string
  emoji: string
  data: { porPlaca: { eq: any; semanasCumpridas: number; cumpriuMeta: boolean }[]; totalSemanas: number; totalCumprindo: number; totalAtivos: number }
  mesLabel: string
}) {
  return (
    <div className="space-y-4">
      <h3 className="text-sm font-black uppercase tracking-widest text-zinc-600 dark:text-zinc-300 flex items-center gap-2">
        <span>{emoji}</span> {titulo}
      </h3>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-zinc-950 p-5 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-sm">
          <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mb-2">Veículos Ativos</p>
          <p className="text-2xl font-black text-zinc-900 dark:text-zinc-50">{data.totalAtivos}</p>
        </div>
        <div className="bg-white dark:bg-zinc-950 p-5 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-sm">
          <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mb-2">Semanas no Mês</p>
          <p className="text-2xl font-black text-zinc-900 dark:text-zinc-50">{data.totalSemanas}</p>
        </div>
        <div className="bg-white dark:bg-zinc-950 p-5 rounded-2xl border border-emerald-200 dark:border-emerald-900/50 shadow-sm">
          <p className="text-[10px] font-black text-emerald-500 uppercase tracking-widest mb-2">Cumprindo a Meta</p>
          <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400">{data.totalCumprindo} / {data.totalAtivos}</p>
        </div>
        <div className="bg-white dark:bg-zinc-950 p-5 rounded-2xl border border-red-200 dark:border-red-900/50 shadow-sm">
          <p className="text-[10px] font-black text-red-500 uppercase tracking-widest mb-2">Abaixo da Meta</p>
          <p className="text-2xl font-black text-red-600 dark:text-red-400">{data.totalAtivos - data.totalCumprindo}</p>
        </div>
      </div>

      <div className="bg-white dark:bg-zinc-950 rounded-3xl border border-zinc-200 dark:border-zinc-800 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-zinc-100 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/50">
          <h4 className="text-[10px] font-black uppercase tracking-widest text-zinc-400">
            Meta: 1 lavagem por semana · {mesLabel}
          </h4>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-100 dark:border-zinc-800">
              <tr>
                <th className="px-6 py-3 font-black uppercase text-zinc-400">Placa</th>
                <th className="px-4 py-3 font-black uppercase text-zinc-400">Módulo</th>
                <th className="px-4 py-3 font-black uppercase text-zinc-400 text-center">Semanas Cumpridas</th>
                <th className="px-4 py-3 font-black uppercase text-zinc-400 text-center">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-50 dark:divide-zinc-900 font-bold">
              {data.porPlaca.map(({ eq, semanasCumpridas, cumpriuMeta }) => (
                <tr key={eq.placa} className="hover:bg-zinc-50/80 dark:hover:bg-zinc-900/50 transition-colors">
                  <td className="px-6 py-3 text-blue-600 dark:text-blue-400 text-sm">{eq.placa}</td>
                  <td className="px-4 py-3 text-zinc-500 font-medium">{eq.modulo || '-'}</td>
                  <td className="px-4 py-3 text-center">{semanasCumpridas} / {data.totalSemanas}</td>
                  <td className="px-4 py-3 text-center">
                    <span className={cn(
                      "px-3 py-1 rounded-full text-[9px] font-black tracking-widest border",
                      cumpriuMeta
                        ? "bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-400 dark:border-emerald-900/30"
                        : "bg-red-100 text-red-700 border-red-200 dark:bg-red-500/20 dark:text-red-400 dark:border-red-900/30"
                    )}>
                      {cumpriuMeta ? 'META CUMPRIDA' : 'ABAIXO DA META'}
                    </span>
                  </td>
                </tr>
              ))}
              {data.porPlaca.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-6 py-10 text-center text-zinc-400 text-xs font-bold uppercase tracking-widest">
                    Nenhum veículo ativo encontrado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// Assinatura simples por toque/mouse num canvas — captura a confirmação de quem lavou/
// conferiu o veículo, sem precisar de biblioteca externa. Opcional: some com "Limpar".
function SignaturePad({ value, onChange }: { value: string; onChange: (dataUrl: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawingRef = useRef(false)
  const hasDrawnRef = useRef(false)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!ctx) return
    ctx.strokeStyle = '#1d4ed8'
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
  }, [])

  // Redesenha a assinatura já salva ao montar/trocar `value` (e limpa quando apagada por
  // fora) — sem isso, reabrir uma seção que tinha recolhido (desmonta/remonta o componente)
  // sempre mostrava o canvas em branco mesmo com a assinatura intacta no estado.
  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!ctx || !canvas) return
    if (!value) {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      hasDrawnRef.current = false
      return
    }
    const img = new Image()
    img.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      hasDrawnRef.current = true
    }
    img.src = value
  }, [value])

  const getPos = (e: React.MouseEvent | React.TouchEvent) => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    const point = 'touches' in e ? e.touches[0] : (e as React.MouseEvent)
    return {
      x: (point.clientX - rect.left) * (canvas.width / rect.width),
      y: (point.clientY - rect.top) * (canvas.height / rect.height)
    }
  }

  const start = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault()
    drawingRef.current = true
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return
    const { x, y } = getPos(e)
    ctx.beginPath()
    ctx.moveTo(x, y)
  }

  const move = (e: React.MouseEvent | React.TouchEvent) => {
    if (!drawingRef.current) return
    e.preventDefault()
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return
    const { x, y } = getPos(e)
    ctx.lineTo(x, y)
    ctx.stroke()
    hasDrawnRef.current = true
  }

  const end = () => {
    if (!drawingRef.current) return
    drawingRef.current = false
    if (hasDrawnRef.current && canvasRef.current) {
      onChange(canvasRef.current.toDataURL('image/png'))
    }
  }

  const limpar = () => {
    const ctx = canvasRef.current?.getContext('2d')
    if (ctx && canvasRef.current) ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height)
    hasDrawnRef.current = false
    onChange('')
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="text-[10px] font-black text-zinc-500 uppercase tracking-wider">Assinatura (opcional)</label>
        {value && (
          <button type="button" onClick={limpar} className="text-[10px] font-black text-red-500 hover:underline uppercase tracking-widest">
            Limpar
          </button>
        )}
      </div>
      <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white overflow-hidden">
        <canvas
          ref={canvasRef}
          width={600}
          height={180}
          className="w-full h-[140px] touch-none cursor-crosshair"
          onMouseDown={start}
          onMouseMove={move}
          onMouseUp={end}
          onMouseLeave={end}
          onTouchStart={start}
          onTouchMove={move}
          onTouchEnd={end}
        />
      </div>
    </div>
  )
}

function UploadBox({ label, field, url, onCapture, onFileSelect, onClear }: any) {
  const fileInputRef = useRef<HTMLInputElement>(null)

  return (
    <div className="relative aspect-square rounded-2xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800/80 overflow-hidden flex flex-col items-center justify-center p-3 group shadow-sm transition-all duration-300">
      {url ? (
        <div className="absolute inset-0">
          <img src={url} alt={label} className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" />
          <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center gap-1.5 transition-all duration-300 pointer-events-none group-hover:pointer-events-auto">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-2.5 py-1 bg-white hover:bg-zinc-100 text-zinc-900 text-[9px] font-black rounded-lg uppercase tracking-wide transition-all shadow-md active:scale-95 pointer-events-auto"
            >
              Galeria
            </button>
            <button
              type="button"
              onClick={() => onCapture(field)}
              className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white text-[9px] font-black rounded-lg uppercase tracking-wide transition-all shadow-md active:scale-95 pointer-events-auto"
            >
              Câmera
            </button>
            <button
              type="button"
              onClick={() => onClear(field)}
              className="px-2.5 py-1 bg-red-650 hover:bg-red-750 text-white text-[9px] font-black rounded-lg uppercase tracking-wide transition-all shadow-md active:scale-95 pointer-events-auto"
            >
              Limpar
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 text-zinc-400 dark:text-zinc-650 group-hover:text-zinc-650 dark:group-hover:text-zinc-400 transition-colors duration-300 w-full h-full">
          <div className="p-2.5 bg-zinc-100 dark:bg-zinc-850 rounded-xl transition-all duration-300 group-hover:scale-110 group-hover:bg-blue-50 dark:group-hover:bg-blue-950/30 group-hover:text-blue-500">
            <Camera size={20} />
          </div>
          <span className="text-[9px] font-black uppercase tracking-wider text-zinc-400 dark:text-zinc-500">{label}</span>
          <div className="flex gap-1 mt-1 opacity-0 group-hover:opacity-100 transition-opacity duration-300">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-2 py-0.5 bg-zinc-200 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-750 text-zinc-700 dark:text-zinc-300 text-[8px] font-black rounded uppercase tracking-wide transition-all pointer-events-auto"
            >
              Galeria
            </button>
            <button
              type="button"
              onClick={() => onCapture(field)}
              className="px-2 py-0.5 bg-blue-600 hover:bg-blue-700 text-white text-[8px] font-black rounded uppercase tracking-wide transition-all pointer-events-auto"
            >
              Câmera
            </button>
          </div>
        </div>
      )}
      <input
        type="file"
        ref={fileInputRef}
        accept="image/*"
        onChange={(e) => onFileSelect(e, field)}
        className="hidden"
      />
    </div>
  )
}

function ImagePreview({ url, label }: any) {
  if (!url) return null
  return (
    <div className="relative group rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800 aspect-square">
      <img src={url} className="w-full h-full object-cover" />
      <div className="absolute bottom-0 inset-x-0 p-2 bg-black/60 backdrop-blur-sm transform translate-y-full group-hover:translate-y-0 transition-transform">
        <p className="text-[9px] font-black text-white uppercase text-center">{label}</p>
      </div>
      <button className="absolute top-2 right-2 p-1.5 bg-black/50 rounded-lg text-white opacity-0 group-hover:opacity-100 transition-opacity">
        <ZoomIn size={12} />
      </button>
    </div>
  )
}
