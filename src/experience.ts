import { randomUUID } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { DatabaseSync } from 'node:sqlite'
import { createFrameWithLayers } from './frames.js'
import { RequestError } from './http.js'

export type Appearance = { locale: 'en' | 'pt-BR', theme: 'system' | 'light' | 'dark' }
export const appearanceContext = new AsyncLocalStorage<Appearance>()
export const appearance = () => appearanceContext.getStore() ?? { locale: 'en', theme: 'system' } as const

export function createExperience(database: DatabaseSync) {
  return {
    read(actor: string): Appearance {
      const entry = database.prepare('SELECT locale, theme FROM accounts WHERE id = ?').get(actor)
      const theme = entry?.theme === 'light' || entry?.theme === 'dark' ? entry.theme : 'system'
      return { theme, locale: entry?.locale === 'pt-BR' ? 'pt-BR' : 'en' }
    },
    save(actor: string, fields: Record<string, unknown>) {
      const { locale, theme } = fields
      if ((locale !== 'en' && locale !== 'pt-BR') || (theme !== 'system' && theme !== 'light' && theme !== 'dark')) {
        throw new RequestError(422, 'INVALID_APPEARANCE', 'Choose a supported language and theme.')
      }
      database.prepare('UPDATE accounts SET locale = ?, theme = ? WHERE id = ?').run(locale, theme, actor)
    },
    showWelcome(actor: string) {
      return database.prepare('SELECT welcome_seen FROM accounts WHERE id = ?').get(actor)?.welcome_seen === 0
    },
    dismiss(actor: string) {
      database.prepare('UPDATE accounts SET welcome_seen = 1 WHERE id = ?').run(actor)
    },
    starter(actor: string) {
      database.exec('BEGIN IMMEDIATE')
      try {
        const existing = database.prepare('SELECT starter_canvas_id FROM accounts WHERE id = ?').get(actor)?.starter_canvas_id
        if (typeof existing === 'string' && database.prepare('SELECT 1 FROM canvases WHERE id = ? AND owner_id = ?').get(existing, actor)) {
          database.exec('COMMIT')
          return existing
        }
        const canvas = randomUUID(), page = randomUUID()
        database.prepare('INSERT INTO canvases (id, owner_id, title, updated_at) VALUES (?, ?, ?, ?)').run(canvas, actor, 'Starter canvas', Date.now())
        database.prepare('INSERT INTO pages (id, canvas_id, title, position) VALUES (?, ?, ?, 0)').run(page, canvas, 'Playground')
        createFrameWithLayers(database, canvas, page, actor, {
          title: 'Your first design', width: 360, height: 240, x: 60, y: 60, fill: '#f3e1d3',
          source: '<style>main{padding:2rem}h1{color:#773628}</style><main><h1>Your first design</h1><p>Select this frame to change its size, color or content. Try adding a layer or a guide.</p></main>',
        }, '[]')
        database.prepare('UPDATE accounts SET welcome_seen = 1, starter_canvas_id = ? WHERE id = ?').run(canvas, actor)
        database.exec('COMMIT')
        return canvas
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
    feedback(actor: string, fields: Record<string, unknown>) {
      const { category, id } = fields
      const body = typeof fields.body === 'string' ? fields.body.trim() : ''
      if (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ||
          (category !== 'idea' && category !== 'problem' && category !== 'other') || !body || body.length > 2000) {
        throw new RequestError(422, 'INVALID_FEEDBACK', 'Choose a category and enter up to 2,000 characters.')
      }
      const previous = database.prepare('SELECT category, body FROM product_feedback WHERE account_id = ? AND request_id = ?').get(actor, id)
      if (previous) {
        if (previous.category === category && previous.body === body) return
        throw new RequestError(409, 'FEEDBACK_ID_REUSED', 'This feedback was already submitted.')
      }
      const now = Date.now()
      const count = database.prepare('SELECT count(*) AS total FROM product_feedback WHERE account_id = ? AND created_at > ?')
        .get(actor, now - 3_600_000)?.total
      if (Number(count) >= 5) throw new RequestError(429, 'FEEDBACK_RATE', 'Wait before submitting more feedback.')
      database.prepare('INSERT INTO product_feedback VALUES (?, ?, ?, ?, ?)').run(actor, id, category, body, now)
    },
  }
}

const portuguese: Record<string, string> = {
  'Skip to content': 'Ir para o conteúdo',
  'All canvases': 'Todas as telas',
  'Sign out': 'Sair',
  'Workspace': 'Espaço de trabalho',
  'Workspaces': 'Espaços de trabalho',
  'Gallery': 'Galeria',
  'Search by canvas title': 'Buscar pelo título da tela',
  'Search canvases': 'Buscar telas',
  'Ownership': 'Propriedade',
  'Any owner': 'Qualquer proprietário',
  'Owned by me': 'Minhas telas',
  'Shared with me': 'Compartilhadas comigo',
  'All workspaces': 'Todos os espaços de trabalho',
  'Personal canvases': 'Telas pessoais',
  'Sort': 'Ordenar',
  'Recently edited': 'Editadas recentemente',
  'Title': 'Título',
  'View': 'Visualização',
  'Grid': 'Grade',
  'List': 'Lista',
  'Search': 'Buscar',
  'Save view preference': 'Salvar preferência de visualização',
  'New canvas title': 'Título da nova tela',
  'Canvas title': 'Título da tela',
  'New canvas': 'Nova tela',
  'Save title': 'Salvar título',
  'Pages': 'Páginas',
  'Frames': 'Quadros',
  'Follow editor': 'Seguir editor',
  'No one': 'Ninguém',
  'Canvas tools': 'Ferramentas da tela',
  'Canvas viewport': 'Área de edição',
  'Zoom in': 'Aumentar zoom',
  'Zoom out': 'Diminuir zoom',
  'Zoom level': 'Nível de zoom',
  'Draw frame': 'Desenhar quadro',
  'Frame review': 'Revisão do quadro',
  'Version history': 'Histórico de versões',
  'Canvas actions': 'Ações da tela',
  'Duplicate canvas': 'Duplicar tela',
  'Play prototype': 'Reproduzir protótipo',
  'Comments': 'Comentários',
  'Post comment': 'Publicar comentário',
  'Appearance': 'Aparência',
  'Theme': 'Tema',
  'Language': 'Idioma',
  'System': 'Sistema',
  'Light': 'Claro',
  'Dark': 'Escuro',
  'New frame name': 'Nome do novo quadro',
  'Add frame': 'Adicionar quadro',
  'Frame name': 'Nome do quadro',
  'Width': 'Largura',
  'Height': 'Altura',
  'Rotation': 'Rotação',
  'Fill': 'Preenchimento',
  'HTML and CSS source': 'Código HTML e CSS',
  'Save frame': 'Salvar quadro',
  'Snap position to guides': 'Alinhar às guias',
  'Move frame to page': 'Mover quadro para outra página',
  'Destination page': 'Página de destino',
  'Delete frame': 'Excluir quadro',
  'This frame is locked.': 'Este quadro está bloqueado.',
  'Canvas view': 'Visualização da tela',
  'Actual size': 'Tamanho real',
  'Fit page': 'Ajustar à página',
  'Pan': 'Mover visualização',
  'Measure': 'Medir',
  'Design system': 'Sistema de design',
  'Fonts and media': 'Fontes e mídia',
  'Design guidelines': 'Diretrizes de design',
  'Save appearance': 'Salvar aparência',
  'Welcome to DesignDesk': 'Boas-vindas ao DesignDesk',
  'Explore a starter canvas': 'Explorar uma tela de exemplo',
  'Dismiss welcome': 'Fechar boas-vindas',
  'Product feedback': 'Opinião sobre o produto',
}
export function t(message: string) {
  return appearance().locale === 'pt-BR' ? portuguese[message] ?? message : message
}
