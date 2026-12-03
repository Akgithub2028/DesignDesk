# Frontend requirements

Route patterns below identify observed destinations. A fresh implementation may choose its own URLs and layouts. Keep destinations bookmarkable and preserve return context.

| Observed destination | Responsibilities |
|---|---|
| `/` | Authenticated home, recent work, canvas grid/list, prompt, search, filters, sorting and onboarding. Self-host signed-out fallback is authentication. Hosted marketing is separate. |
| `/auth` and guarded deep links | Sign in, signup when allowed, provider sign-in, password reset, verification recovery, validation and optional OIDC redirect/manual fallback. |
| `/c/{canvas}` | Canvas and page/layer navigation, spatial tools, selection/inspection, design and prototype authoring, import/export, approval, history, sharing, agents, comments, activity and memory. Preserve deep-link context for frames, elements, threads and pages. |
| `/c/{canvas}/proto` | Authenticated presentation, history, overlays, frame navigation, optional controls and prototype comments. |
| `/w/{workspace}` | Shared canvases, people/invitations/roles, workspace permissions and billing/library management. |
| `/community` | Browse published designs and copy an eligible design into personal ownership. |
| `/settings` | General, Agent, Fonts, Keys, Webhooks, Account, Plan and Appearance sections, with section deep links. |
| `/integrations` | Browse configured providers, connect/manage/disconnect accounts and see unavailable/error states. |
| `/automations` and `/automations/{automation}` | List workflows, edit trigger, ordered steps and destinations, enable/disable, run now and inspect execution history. |
| `/admin` | Restricted instance overview, accounts, canvases, workspaces, agent feedback/metrics and sign-in policy. Support inspection has a persistent identity banner and exit action. |
| `/oauth/consent` | Identify application and account, display requests, approve/deny and return safely. |
| `/cli/connect`, `/cli/device`, `/editor/connect` | Browser authorization and device-code or editor handoff with explicit status. |
| `/desktop/signin`, `/desktop/handoff`, `/desktop/connect`, client-specific desktop setup destinations | Browser/native handoff, provider callbacks and local client setup. |

## Interaction contracts

- **Home/workspace.** Filter by owner and scope; search by design title through a searchable palette or list. Support sort and view-mode persistence where appropriate. Use explicit loading, empty-results, no-canvases and fetch-failure states. The independent implementation should paginate potentially large admin and provider lists with stable ordering.
- **Editor.** Keep tool mode, viewport, current page, selections, provisional gestures, committed revision and remote presence distinct. Support pointer, wheel, keyboard and touch with context-aware shortcuts. Editing text or form fields takes precedence over global shortcuts. Panel sizing and collapse can persist locally. Include layer trees, page organizer, bounded numeric/color/text/style controls, token/component tabs, source and element editing. Preview locked/hidden states and mixed field values. Disable action affordances at the correct permission boundary.
- **Navigation.** Canvas to home, workspace or another canvas; people/avatar follow; linked page or thread jumps; inspect/present transitions; browser Back/Forward for prototype navigation. Preserve drafts across panel focus changes and block accidental loss where recoverable.
- **Dialogs and notifications.** Sharing/invites, export, imports, version preview, approval, provider grants, destructive actions and upgrade flows need clear affected scope, dismiss/escape policy and recovery. Loading and save progress should distinguish fetch, local gesture, confirmed write, reconnect and conflict. Show terminal task failure as failure and include retry, reconnect, or configuration action when relevant.
- **Forms.** Validate required/format errors at input or submit; preserve user input for correctable failures. Pending submissions block duplicate commits. Return focus to the field or inline error. Avoid displaying account existence on unauthenticated recovery until appropriate proof.
- **Responsive.** Desktop supports high-density panels and precision tools. Tablet supports touch gestures and available editing controls. Phones prioritize pan/pinch, selection, comment, share and inspection with compact panels/sheets. Respect safe areas, small viewports and orientation changes. Native applications have their own supported subsets.
- **Accessibility.** Provide keyboard-operable menus, trees, dialogs, settings, prototype navigation and alternative design operations where possible. Give non-text controls accessible names, preserve focus and stable relationships, identify status without color alone and support reduced motion/contrast. WCAG 2.2 AA is a proposed target and needs independent verification. User-authored prototype content can have separate accessibility issues.
- **Internationalization.** Localize system chrome, accessibility names, validation messages, numbers and dates. Keep user-authored content as entered. The observed locale set is English and Brazilian Portuguese.
