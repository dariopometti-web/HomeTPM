/**
 * Shared legal + support content module (Nov 2026).
 *
 * Single source of truth for Privacy Policy, Terms of Use and Support copy.
 * Consumed by both:
 *   • the in-app screens (app/legal/privacy.tsx, app/legal/terms.tsx) —
 *     required by App Store review to be reachable from Settings.
 *   • the public web pages (app/privacy.tsx, app/terms.tsx, app/support.tsx) —
 *     linked from App Store Connect and from the marketing landing at "/".
 *
 * Guarantees the two surfaces never drift apart.
 *
 * Rules the copy must respect:
 *   • Data controller: Dario Pometti (natural person, GDPR art. 4.7).
 *   • App/product name: HomeTPM.
 *   • Contact email: hometpm.app@outlook.com.
 *   • Never hard-code product prices — the Terms simply reference "the price
 *     shown in the App Store at the time of purchase" so Apple can update
 *     the amount without a document revision.
 *   • Describe only data the app actually processes today; do not speculate
 *     about future features.
 */

export const LEGAL = {
  updatedISO: '2026-08-14',
  contactEmail: 'hometpm.app@outlook.com',
  controllerName: 'Dario Pometti',
  productName: 'HomeTPM',
  proSku: 'HomeTPM Pro',
  // Public URLs referenced from in-app paywall + manage-subscription screens
  // (Apple 3.1.2(c) compliance — subscription apps must expose Privacy Policy
  // and EULA links from within the app itself).
  //
  // - PRIVACY_URL / TERMS_URL / SUPPORT_URL point to the official HomeTPM
  //   public website hosted on GitHub Pages (repository:
  //   github.com/dariopometti-web/HomeTPM, published at
  //   https://dariopometti-web.github.io/HomeTPM/). This site is the
  //   canonical public surface for App Store Connect metadata and Apple
  //   3.1.2(c) subscription compliance. These URLs MUST match the
  //   "Privacy Policy URL" / "EULA URL" / "Support URL" fields configured
  //   in App Store Connect → App Information; using the preview/dev host
  //   would trigger a "no functional link" rejection.
  // - EULA_URL is Apple's Standard End User License Agreement, as required
  //   for auto-renewable subscriptions unless the app ships a custom EULA
  //   accepted by App Review.
  privacyUrl: 'https://dariopometti-web.github.io/HomeTPM/privacy.html',
  termsUrl: 'https://dariopometti-web.github.io/HomeTPM/terms.html',
  supportUrl: 'https://dariopometti-web.github.io/HomeTPM/support.html',
  eulaUrl: 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/',
};

// ---------------------------------------------------------------------------
// PRIVACY POLICY — Italian + English.
// The content mirrors exactly what the app processes today:
//   - Local preferences, rooms, tasks, appliances, home features
//   - Digital Twin composition (grid coordinates)
//   - Optional location (Open-Meteo) for weather
//   - Prompts + images sent to Anthropic Claude (AI Assistant + AI Vision)
//   - Subscription state via Apple + RevenueCat
//   - Essential technical logs (no advertising trackers, no analytics SDK)
// ---------------------------------------------------------------------------

export type LegalSection = { title: string; body: string };

export const PRIVACY_IT: LegalSection[] = [
  {
    title: '1. Titolare del trattamento',
    body:
      'Il titolare del trattamento dei dati personali di HomeTPM è Dario Pometti (persona fisica), ' +
      'contattabile all\'indirizzo hometpm.app@outlook.com. ' +
      'HomeTPM è il nome del prodotto/app pubblicato sull\'App Store.',
  },
  {
    title: '2. Dati che trattiamo',
    body:
      'HomeTPM raccoglie e conserva esclusivamente i dati funzionali al servizio:\n' +
      '• Identità: quando accedi tramite Sign in with Apple, riceviamo dall\'Apple un identificativo pseudonimo stabile (campo `sub`). Non salviamo l\'identificativo in chiaro: conserviamo esclusivamente un hash SHA-256 non reversibile. Non richiediamo né conserviamo il tuo nome o la tua email (l\'app usa lo scope minimo di Apple).\n' +
      '• Sessione: sul tuo dispositivo memorizziamo un access token e un refresh token nel Keychain di iOS. Nessuno dei due token viene mai condiviso al di fuori del tuo dispositivo o dei nostri server.\n' +
      '• Configurazione della tua casa: stanze, elettrodomestici (marca/modello facoltativi), attività di manutenzione, cronologia dei completamenti.\n' +
      '• Preferenze personali: profilo casa, ritmo giornaliero, presenza di robot, animali domestici, caratteristiche opzionali (piante, giardino, camino, barbecue, piscina, ecc.).\n' +
      '• Composizione del Digital Twin (posizione delle stanze sulla griglia interna).\n' +
      '• Località approssimativa scelta dall\'utente in onboarding o da geolocalizzazione, usata unicamente per la previsione meteo.\n' +
      '• Contenuti inviati all\'AI Assistant: il testo dei tuoi messaggi e il contesto della conversazione (stanza, elettrodomestico, attività di riferimento).\n' +
      '• Immagini scattate all\'interno della funzione AI Vision (riconoscimento elettrodomestici).\n' +
      '• Stato dell\'abbonamento HomeTPM Pro (identificativo entitlement, prodotto attivo, data di scadenza) ottenuto tramite Apple StoreKit e RevenueCat.\n' +
      '• Log tecnici essenziali (errori applicativi, timestamp richieste API) per garantire il corretto funzionamento del servizio.\n\n' +
      'HomeTPM NON raccoglie: nome/email dell\'utente, contatti della rubrica, cronologia posizione continua, dati sanitari, ' +
      'identificatori pubblicitari (IDFA/AAID), tracciamento cross-app.',
  },
  {
    title: '3. Finalità e base giuridica (GDPR)',
    body:
      '• Erogazione del servizio — base: esecuzione del contratto (art. 6.1.b GDPR).\n' +
      '• Elaborazione della richiesta AI Assistant / AI Vision — base: consenso implicito con l\'invio della richiesta (art. 6.1.a).\n' +
      '• Meteo tramite località — base: consenso al momento dell\'attivazione (art. 6.1.a).\n' +
      '• Sicurezza, prevenzione abusi, log tecnici — base: legittimo interesse (art. 6.1.f).\n' +
      '• Gestione abbonamento e ricevute — base: esecuzione del contratto e obblighi di legge.',
  },
  {
    title: '4. Con chi condividiamo i dati',
    body:
      'HomeTPM condivide dati SOLO con i seguenti fornitori tecnici, ciascuno per la propria funzione specifica:\n\n' +
      '• Anthropic PBC — modelli della famiglia Claude (es. Claude Sonnet 4.5) usati per l\'AI Assistant, i suggerimenti AI e AI Vision. ' +
      'Viene inviato esclusivamente il payload della singola richiesta (testo del messaggio + contesto attività/stanza/elettrodomestico, oppure la foto scattata). ' +
      'I dati inviati NON vengono usati da Anthropic per addestrare modelli.\n\n' +
      '• RevenueCat, Inc. — gestione dell\'abbonamento e delle ricevute (identificativo anonimo di dispositivo, entitlement, prodotto attivo, data scadenza).\n\n' +
      '• Apple Inc. — elaborazione dei pagamenti in-app tramite App Store. HomeTPM non riceve mai i dati della tua carta o del tuo Apple ID.\n\n' +
      '• Open-Meteo — coordinate approssimative (non identificative) per la previsione meteo.\n\n' +
      'HomeTPM NON vende, cede o affitta i tuoi dati a terzi. Non pubblichiamo annunci e non usiamo network pubblicitari.',
  },
  {
    title: '5. Dove risiedono i dati',
    body:
      'I dati di gestione della casa sono conservati su server situati nell\'Unione Europea (Emergent Cloud). ' +
      'I fornitori AI (Anthropic) e i sistemi di gestione abbonamenti (RevenueCat, Apple) operano anche su server statunitensi, ' +
      'con clausole contrattuali standard UE (SCC) a garanzia del trasferimento.',
  },
  {
    title: '6. Tempi di conservazione',
    body:
      'I dati sono conservati finché utilizzi l\'app. Puoi eliminare l\'account in qualsiasi momento dalle Impostazioni ' +
      '(→ "Elimina il mio account"). I backup vengono ruotati entro 30 giorni. ' +
      'Le conversazioni con l\'AI Assistant sono conservate solo localmente sul tuo dispositivo e sul tuo account, ' +
      'e possono essere cancellate manualmente dalla schermata Assistant.',
  },
  {
    title: '7. I tuoi diritti',
    body:
      'In quanto interessato hai il diritto di:\n' +
      '• accedere ai tuoi dati personali;\n' +
      '• richiederne rettifica o cancellazione;\n' +
      '• opporti al trattamento;\n' +
      '• esportare i tuoi dati in formato leggibile (funzione "Esporta i miei dati" in Impostazioni);\n' +
      '• revocare il consenso in qualsiasi momento;\n' +
      '• proporre reclamo al Garante per la Protezione dei Dati Personali.\n\n' +
      'Per esercitare questi diritti scrivi a hometpm.app@outlook.com.',
  },
  {
    title: '8. Minori',
    body:
      'HomeTPM è destinato a utenti di età pari o superiore a 13 anni (16 anni in alcuni Paesi UE). ' +
      'Non raccogliamo consapevolmente dati di minori sotto l\'età minima applicabile.',
  },
  {
    title: '9. Modifiche a questa Privacy Policy',
    body:
      'Eventuali aggiornamenti sostanziali saranno notificati direttamente in-app e la data di "Ultimo aggiornamento" ' +
      'in cima a questa pagina verrà rivista. Ti invitiamo a rivederla periodicamente.',
  },
  {
    title: '10. Contatti',
    body:
      'Titolare del trattamento: Dario Pometti\n' +
      'Email: hometpm.app@outlook.com',
  },
];

export const PRIVACY_EN: LegalSection[] = [
  {
    title: '1. Data controller',
    body:
      'The data controller for HomeTPM is Dario Pometti (natural person), ' +
      'reachable at hometpm.app@outlook.com. ' +
      'HomeTPM is the name of the product/app published on the App Store.',
  },
  {
    title: '2. Data we process',
    body:
      'HomeTPM collects and stores only data that is functional to the service:\n' +
      '• Identity: when you sign in with Apple, we receive a stable pseudonymous identifier (`sub`) from Apple. We DO NOT store it in clear text: we only keep a non-reversible SHA-256 hash. We do not request nor store your name or email (the app uses the minimum Apple scope).\n' +
      '• Session: your device stores an access token and a refresh token in the iOS Keychain. Neither token is ever shared outside your device or our servers.\n' +
      '• Your home configuration: rooms, appliances (optional brand/model), maintenance tasks, completion history.\n' +
      '• Personal preferences: house profile, daily pace, robot presence, pets, optional home features (plants, garden, fireplace, barbecue, pool, etc.).\n' +
      '• Digital Twin composition (room positions on the internal grid).\n' +
      '• Approximate location chosen at onboarding or via geolocation, used solely for the weather forecast.\n' +
      '• Content sent to the AI Assistant: the text of your messages and the conversation context (room, appliance, task).\n' +
      '• Photos taken via the AI Vision function (appliance recognition).\n' +
      '• HomeTPM Pro subscription state (entitlement identifier, active product, expiry date) obtained via Apple StoreKit and RevenueCat.\n' +
      '• Essential technical logs (app errors, API request timestamps) to keep the service running correctly.\n\n' +
      'HomeTPM DOES NOT collect: user name/email, address book contacts, continuous location history, health data, ' +
      'advertising identifiers (IDFA/AAID), or cross-app tracking.',
  },
  {
    title: '3. Purposes and legal basis (GDPR)',
    body:
      '• Delivering the service — basis: contract performance (GDPR art. 6.1.b).\n' +
      '• Processing your AI Assistant / AI Vision requests — basis: implicit consent when you send the request (art. 6.1.a).\n' +
      '• Weather via location — basis: consent given at activation (art. 6.1.a).\n' +
      '• Security, abuse prevention, technical logs — basis: legitimate interest (art. 6.1.f).\n' +
      '• Subscription and receipt management — basis: contract performance and legal obligation.',
  },
  {
    title: '4. Who we share data with',
    body:
      'HomeTPM shares data ONLY with the following technical providers, each for their specific function:\n\n' +
      '• Anthropic PBC — Claude family models (e.g. Claude Sonnet 4.5) used for the AI Assistant, AI tips and AI Vision. ' +
      'Only the payload of the individual request is sent (message text + task/room/appliance context, or the captured photo). ' +
      'Data sent is NOT used by Anthropic to train models.\n\n' +
      '• RevenueCat, Inc. — subscription and receipt management (anonymous device identifier, entitlement, active product, expiry date).\n\n' +
      '• Apple Inc. — in-app payment processing via the App Store. HomeTPM never receives your card or Apple ID details.\n\n' +
      '• Open-Meteo — approximate coordinates (non-identifying) for the weather forecast.\n\n' +
      'HomeTPM DOES NOT sell, license or rent your data to third parties. No ads, no advertising networks.',
  },
  {
    title: '5. Where data resides',
    body:
      'Home management data is stored on servers located in the European Union (Emergent Cloud). ' +
      'AI providers (Anthropic) and subscription management systems (RevenueCat, Apple) also operate on US servers, ' +
      'under EU Standard Contractual Clauses (SCC) to safeguard the transfer.',
  },
  {
    title: '6. Retention',
    body:
      'Data is kept as long as you use the app. You can delete your account at any time from Settings ' +
      '(→ "Delete my account"). Backups rotate within 30 days. ' +
      'AI Assistant conversations are kept only on your device and your account and can be cleared manually ' +
      'from the Assistant screen.',
  },
  {
    title: '7. Your rights',
    body:
      'As data subject you have the right to:\n' +
      '• access your personal data;\n' +
      '• request rectification or deletion;\n' +
      '• object to processing;\n' +
      '• export your data in a portable format ("Export my data" in Settings);\n' +
      '• withdraw consent at any time;\n' +
      '• lodge a complaint with your local Data Protection Authority.\n\n' +
      'To exercise these rights write to hometpm.app@outlook.com.',
  },
  {
    title: '8. Minors',
    body:
      'HomeTPM is intended for users aged 13 or older (16 in some EU countries). ' +
      'We do not knowingly collect data from minors below the applicable minimum age.',
  },
  {
    title: '9. Changes to this Privacy Policy',
    body:
      'Any material update will be notified in-app and the "Last updated" date at the top of this page will be revised. ' +
      'We encourage you to review it periodically.',
  },
  {
    title: '10. Contact',
    body:
      'Data controller: Dario Pometti\n' +
      'Email: hometpm.app@outlook.com',
  },
];

// ---------------------------------------------------------------------------
// TERMS OF USE — Italian + English.
// Do NOT hard-code specific prices — reference "the price shown in the App
// Store at the time of purchase" so Apple can update pricing without a
// document revision. Auto-renewable subscriptions comply with Apple's own
// EULA clauses (Standard EULA / paid apps agreement).
// ---------------------------------------------------------------------------

export const TERMS_IT: LegalSection[] = [
  {
    title: '1. Titolare e oggetto del contratto',
    body:
      'HomeTPM è un\'applicazione mobile fornita da Dario Pometti (persona fisica, di seguito "il Titolare"), ' +
      'contattabile all\'indirizzo hometpm.app@outlook.com. ' +
      'L\'uso dell\'app costituisce accettazione integrale dei presenti Termini d\'uso.',
  },
  {
    title: '2. Licenza d\'uso',
    body:
      'Il Titolare concede all\'utente una licenza limitata, non esclusiva, non trasferibile e revocabile per installare ' +
      'e utilizzare HomeTPM su dispositivi Apple in conformità con l\'Apple Standard End User License Agreement (EULA) ' +
      'e con quanto stabilito da Apple Media Services Terms and Conditions. In caso di conflitto tra i presenti Termini e ' +
      'l\'EULA Apple, prevalgono i contenuti dell\'EULA Apple limitatamente alla distribuzione tramite App Store.',
  },
  {
    title: '3. Account e accesso',
    body:
      'L\'accesso a HomeTPM avviene esclusivamente tramite Sign in with Apple. Non sono previsti account con email/password né ' +
      'registrazione manuale. Al primo accesso, HomeTPM crea automaticamente un account pseudonimo legato al tuo Apple ID (identificato ' +
      'da un hash SHA-256 non reversibile del campo `sub` fornito da Apple) e una "Casa" (Home) di default a te associata.\n\n' +
      '• Non richiediamo né conserviamo il tuo nome o la tua email — usiamo lo scope minimo di Apple.\n' +
      '• Access token e refresh token vengono salvati esclusivamente nel Keychain iOS del tuo dispositivo.\n' +
      '• Sei l\'unico proprietario (owner) della tua Home; gli altri utenti non possono accedere ai tuoi dati (isolamento multi-tenant).\n' +
      '• Puoi eliminare in qualsiasi momento l\'account (con tutti i dati associati sui nostri server) da Impostazioni → "Elimina il mio account".\n' +
      '• Se revochi Sign in with Apple da Impostazioni iOS → Apple ID → Sicurezza → App che usano il tuo Apple ID, l\'account HomeTPM verrà chiuso e i dati eliminati alla successiva sincronizzazione.',
  },
  {
    title: '3. Funzionalità e limitazioni',
    body:
      'HomeTPM offre strumenti di gestione domestica basati sul metodo Total Productive Maintenance: pianificazione delle attività, ' +
      'Digital Twin, AI Assistant, AI Vision, Home Health Score e altre funzionalità mostrate nell\'app. ' +
      'Alcune funzionalità (AI Assistant, AI Vision, funzionalità Premium) richiedono un abbonamento HomeTPM Pro attivo. ' +
      'Il Titolare si riserva il diritto di modificare, sospendere o interrompere singole funzionalità dandone comunicazione ragionevole.',
  },
  {
    title: '4. Abbonamento HomeTPM Pro',
    body:
      'HomeTPM Pro è un abbonamento a pagamento con rinnovo automatico offerto nelle seguenti opzioni:\n' +
      '• HomeTPM Pro Mensile (rinnovo mensile);\n' +
      '• HomeTPM Pro Annuale (rinnovo annuale).\n\n' +
      'Il prezzo, la valuta e la periodicità applicati sono quelli mostrati nell\'app e nell\'App Store al momento dell\'acquisto ' +
      'e possono variare per Paese/regione secondo il listino Apple.\n\n' +
      'Modalità di pagamento e rinnovo:\n' +
      '• Il pagamento viene addebitato sull\'Apple ID dell\'utente al momento della conferma dell\'acquisto.\n' +
      '• Il rinnovo è automatico e viene addebitato entro 24 ore prima della scadenza del periodo in corso, ' +
      'salvo cancellazione preventiva.\n' +
      '• L\'utente può gestire l\'abbonamento, modificarne il piano, disattivare il rinnovo automatico o cancellarlo ' +
      'in qualsiasi momento dalla pagina "Abbonamenti" del proprio Apple ID (Impostazioni → Apple ID → Abbonamenti).\n' +
      '• Il pulsante "Gestisci abbonamento" all\'interno di HomeTPM apre la stessa pagina Apple.\n' +
      '• La disattivazione del rinnovo automatico ha effetto al termine del periodo di fatturazione corrente; ' +
      'non sono previsti rimborsi per periodi già maturati salvo diverse disposizioni di legge o dell\'App Store.\n\n' +
      'Cambio di piano (upgrade/downgrade):\n' +
      '• I passaggi da mensile ad annuale (upgrade) sono generalmente immediati con proration gestita da Apple.\n' +
      '• I passaggi da annuale a mensile (downgrade) sono effettivi al prossimo rinnovo, secondo le regole di Apple.\n' +
      'Le tempistiche esatte sono determinate dall\'App Store.',
  },
  {
    title: '5. Rimborsi',
    body:
      'Le richieste di rimborso sono gestite esclusivamente da Apple secondo le proprie politiche, ' +
      'tramite reportaproblem.apple.com o dalla propria area Acquisti. Il Titolare non ha accesso ai dati di pagamento e ' +
      'non può emettere rimborsi direttamente.',
  },
  {
    title: '6. Contenuti dell\'utente',
    body:
      'L\'utente resta unico titolare dei contenuti che inserisce in HomeTPM (nome stanze, elettrodomestici, note attività, foto AI Vision, ' +
      'messaggi AI Assistant). Il Titolare non rivendica proprietà su tali contenuti e li usa solo per fornire il servizio, ' +
      'come descritto nella Privacy Policy.',
  },
  {
    title: '7. Uso corretto',
    body:
      'L\'utente si impegna a non utilizzare HomeTPM per: (a) violare la legge; (b) danneggiare, disabilitare o compromettere il servizio; ' +
      '(c) trasmettere contenuti illegali o offensivi al modello AI; (d) tentare di accedere ai dati di altri utenti; (e) effettuare ' +
      'reverse engineering non consentito dalla legge.',
  },
  {
    title: '8. Assenza di garanzie e limitazione di responsabilità',
    body:
      'HomeTPM è fornito "così com\'è". Nei limiti massimi consentiti dalla legge applicabile, il Titolare non fornisce garanzie ' +
      'espresse o implicite sull\'idoneità dell\'app a scopi specifici, sull\'accuratezza dei suggerimenti dell\'AI Assistant o AI Vision, ' +
      'sulla previsione meteo o sul funzionamento ininterrotto del servizio. ' +
      'I consigli di manutenzione forniti dall\'app non sostituiscono la consulenza di tecnici qualificati per operazioni potenzialmente pericolose ' +
      '(impianti elettrici, gas, camini, piscine, ecc.).\n\n' +
      'La responsabilità del Titolare, dove non escludibile per legge, è limitata all\'importo pagato dall\'utente per l\'abbonamento ' +
      'nei 12 mesi precedenti l\'evento che ha causato il danno.',
  },
  {
    title: '9. Modifiche ai Termini',
    body:
      'Il Titolare può modificare i presenti Termini per motivi legali, tecnici o commerciali. ' +
      'Le modifiche sostanziali saranno notificate in-app con ragionevole preavviso. ' +
      'L\'uso continuato dell\'app dopo la notifica costituisce accettazione dei Termini aggiornati.',
  },
  {
    title: '10. Legge applicabile e foro',
    body:
      'I presenti Termini sono regolati dalla legge italiana. Per le controversie che coinvolgono consumatori si applica la ' +
      'giurisdizione del foro di residenza del consumatore ai sensi delle norme applicabili. ' +
      'Restano fermi i diritti inderogabili del consumatore.',
  },
  {
    title: '11. Contatti',
    body:
      'Titolare: Dario Pometti\n' +
      'Email: hometpm.app@outlook.com',
  },
];

export const TERMS_EN: LegalSection[] = [
  {
    title: '1. Provider and scope',
    body:
      'HomeTPM is a mobile application provided by Dario Pometti (natural person, hereinafter "the Provider"), ' +
      'reachable at hometpm.app@outlook.com. ' +
      'Using the app constitutes full acceptance of these Terms of Use.',
  },
  {
    title: '2. Licence',
    body:
      'The Provider grants the user a limited, non-exclusive, non-transferable and revocable licence to install ' +
      'and use HomeTPM on Apple devices in compliance with Apple\'s Standard End User License Agreement (EULA) and ' +
      'the Apple Media Services Terms and Conditions. In case of conflict between these Terms and the Apple EULA, ' +
      'the Apple EULA prevails with respect to App Store distribution.',
  },
  {
    title: '3. Account and sign-in',
    body:
      'HomeTPM sign-in is available exclusively via Sign in with Apple. There are no email/password accounts and no ' +
      'manual registration. On first sign-in, HomeTPM automatically creates a pseudonymous account linked to your Apple ID ' +
      '(identified by a non-reversible SHA-256 hash of Apple\'s `sub` claim) and a default "Home" owned by you.\n\n' +
      '• We do not request or store your name or email — the app uses Apple\'s minimum scope.\n' +
      '• Access tokens and refresh tokens are stored exclusively in the iOS Keychain of your device.\n' +
      '• You are the sole owner of your Home; other users cannot access your data (multi-tenant isolation).\n' +
      '• You can delete the account (and all associated data on our servers) at any time from Settings → "Delete my account".\n' +
      '• If you revoke Sign in with Apple from iOS Settings → Apple ID → Security → Apps using Apple ID, your HomeTPM account will be closed and data erased at the next sync.',
  },
  {
    title: '3. Features and limitations',
    body:
      'HomeTPM offers home management tools based on the Total Productive Maintenance method: task planning, Digital Twin, ' +
      'AI Assistant, AI Vision, Home Health Score and other features presented in the app. ' +
      'Some features (AI Assistant, AI Vision, Premium features) require an active HomeTPM Pro subscription. ' +
      'The Provider reserves the right to change, suspend or discontinue individual features with reasonable notice.',
  },
  {
    title: '4. HomeTPM Pro subscription',
    body:
      'HomeTPM Pro is a paid auto-renewable subscription available in the following options:\n' +
      '• HomeTPM Pro Monthly (monthly renewal);\n' +
      '• HomeTPM Pro Yearly (yearly renewal).\n\n' +
      'The price, currency and periodicity applied are those displayed in the app and on the App Store at the time of purchase ' +
      'and may vary by country/region based on Apple\'s price schedule.\n\n' +
      'Payment and renewal:\n' +
      '• Payment is charged to the user\'s Apple ID upon confirmation of the purchase.\n' +
      '• The subscription automatically renews within 24 hours before the end of the current period, unless cancelled beforehand.\n' +
      '• The user can manage the subscription, change plan, disable auto-renew or cancel at any time from the "Subscriptions" ' +
      'page of their Apple ID (Settings → Apple ID → Subscriptions).\n' +
      '• The "Manage subscription" button inside HomeTPM opens the same Apple page.\n' +
      '• Cancelling auto-renew takes effect at the end of the current billing period; no refunds are due for periods already elapsed ' +
      'unless otherwise required by law or by App Store policies.\n\n' +
      'Plan change (upgrade/downgrade):\n' +
      '• Upgrades from monthly to yearly are generally immediate with proration handled by Apple.\n' +
      '• Downgrades from yearly to monthly take effect at the next renewal, per Apple rules.\n' +
      'Exact timings are determined by the App Store.',
  },
  {
    title: '5. Refunds',
    body:
      'Refund requests are handled exclusively by Apple according to its own policies, via reportaproblem.apple.com or ' +
      'the user\'s Purchase History. The Provider does not have access to payment data and cannot issue refunds directly.',
  },
  {
    title: '6. User content',
    body:
      'The user remains sole owner of content entered into HomeTPM (room names, appliances, task notes, AI Vision photos, ' +
      'AI Assistant messages). The Provider claims no ownership over such content and uses it only to deliver the service, ' +
      'as described in the Privacy Policy.',
  },
  {
    title: '7. Acceptable use',
    body:
      'The user agrees not to use HomeTPM to: (a) violate any law; (b) damage, disable or compromise the service; ' +
      '(c) submit unlawful or offensive content to the AI model; (d) attempt to access other users\' data; (e) reverse engineer ' +
      'the app beyond what is permitted by law.',
  },
  {
    title: '8. No warranty and limitation of liability',
    body:
      'HomeTPM is provided "as is". To the maximum extent permitted by applicable law, the Provider gives no express or implied ' +
      'warranties regarding fitness for a particular purpose, accuracy of AI Assistant / AI Vision suggestions, weather forecasts, ' +
      'or uninterrupted operation. Maintenance advice provided by the app does NOT replace consultation with qualified technicians ' +
      'for potentially hazardous operations (electrical, gas, chimneys, pools, etc.).\n\n' +
      'The Provider\'s liability, where it cannot be excluded by law, is limited to the amount paid by the user for the subscription ' +
      'in the 12 months preceding the event giving rise to the damage.',
  },
  {
    title: '9. Changes to these Terms',
    body:
      'The Provider may amend these Terms for legal, technical or commercial reasons. Material changes will be notified in-app ' +
      'with reasonable notice. Continued use of the app after notice constitutes acceptance of the updated Terms.',
  },
  {
    title: '10. Governing law and venue',
    body:
      'These Terms are governed by Italian law. For consumer disputes, the consumer\'s place-of-residence jurisdiction applies ' +
      'as required by applicable law. Consumers\' non-waivable rights remain unaffected.',
  },
  {
    title: '11. Contact',
    body:
      'Provider: Dario Pometti\n' +
      'Email: hometpm.app@outlook.com',
  },
];

// ---------------------------------------------------------------------------
// SUPPORT — user-facing help content, kept short.
// ---------------------------------------------------------------------------

export type SupportFaq = { q: string; a: string };

export const SUPPORT_IT: {
  intro: string;
  faqs: SupportFaq[];
  contactHeadline: string;
  contactBody: string;
} = {
  intro:
    'Ciao! Siamo qui per aiutarti a usare HomeTPM al meglio. Se non trovi la risposta qui sotto, scrivici via email: rispondiamo di solito entro 1–2 giorni lavorativi.',
  faqs: [
    {
      q: 'Come cancello o cambio l\'abbonamento HomeTPM Pro?',
      a:
        'Gli abbonamenti sono gestiti direttamente dal tuo Apple ID. Vai in Impostazioni iPhone → tocca il tuo nome → "Abbonamenti" e seleziona HomeTPM. ' +
        'In alternativa, apri HomeTPM → Impostazioni → "Gestisci abbonamento": ti porteremo alla stessa pagina Apple.',
    },
    {
      q: 'Come funziona il ripristino degli acquisti?',
      a:
        'Se hai cambiato dispositivo o reinstallato l\'app, apri HomeTPM → Impostazioni → "Gestisci abbonamento" → "Ripristina acquisti". ' +
        'Assicurati di aver effettuato l\'accesso con lo stesso Apple ID usato all\'acquisto originale.',
    },
    {
      q: 'Perché l\'AI Assistant non risponde?',
      a:
        'L\'AI Assistant richiede una connessione internet attiva e un abbonamento HomeTPM Pro attivo. Verifica entrambe le condizioni. ' +
        'Se il problema persiste, prova a chiudere e riaprire l\'app o scrivici allegando cosa stavi facendo.',
    },
    {
      q: 'Posso usare HomeTPM senza posizione?',
      a:
        'Sì. La posizione è facoltativa e serve solo per la previsione meteo. Se preferisci non condividerla, tutte le altre funzioni ' +
        '(stanze, task, Digital Twin, AI Assistant) restano pienamente disponibili.',
    },
    {
      q: 'Come esporto o cancello i miei dati?',
      a:
        'Vai in Impostazioni → "Esporta i miei dati" per ricevere un file JSON con tutti i tuoi contenuti. ' +
        'Per la cancellazione, in Impostazioni troverai "Elimina il mio account": rimuoveremo tutti i dati dai nostri server.',
    },
    {
      q: 'Le mie foto/messaggi AI sono usati per addestrare modelli?',
      a:
        'No. I dati inviati ad Anthropic (Claude) non vengono usati per addestrare modelli, secondo l\'accordo che abbiamo in essere con loro. ' +
        'Per dettagli completi consulta la Privacy Policy.',
    },
  ],
  contactHeadline: 'Contatto diretto',
  contactBody:
    'Se hai bisogno di aiuto o vuoi segnalare un problema, scrivici a hometpm.app@outlook.com specificando: modello del dispositivo, ' +
    'versione dell\'app (Impostazioni → Info sull\'app) e una breve descrizione del problema. Rispondiamo di solito entro 1–2 giorni lavorativi.',
};

export const SUPPORT_EN: typeof SUPPORT_IT = {
  intro:
    'Hi! We are here to help you get the most out of HomeTPM. If you don\'t find your answer below, email us: we usually reply within 1–2 business days.',
  faqs: [
    {
      q: 'How do I cancel or change my HomeTPM Pro subscription?',
      a:
        'Subscriptions are managed directly through your Apple ID. Go to iPhone Settings → tap your name → "Subscriptions" and pick HomeTPM. ' +
        'Alternatively, inside HomeTPM tap Settings → "Manage subscription": we will take you to the same Apple page.',
    },
    {
      q: 'How does Restore Purchases work?',
      a:
        'If you changed device or reinstalled the app, open HomeTPM → Settings → "Manage subscription" → "Restore purchases". ' +
        'Make sure you are signed in with the same Apple ID used at the original purchase.',
    },
    {
      q: 'Why is the AI Assistant not responding?',
      a:
        'The AI Assistant needs an active internet connection and an active HomeTPM Pro subscription. Check both. ' +
        'If the issue persists, try closing and reopening the app, or write to us describing what you were doing.',
    },
    {
      q: 'Can I use HomeTPM without location?',
      a:
        'Yes. Location is optional and only used for the weather forecast. If you prefer not to share it, all other features ' +
        '(rooms, tasks, Digital Twin, AI Assistant) remain fully available.',
    },
    {
      q: 'How do I export or delete my data?',
      a:
        'In Settings → "Export my data" you can download a JSON file with all your content. ' +
        'For deletion, use Settings → "Delete my account": we will remove all your data from our servers.',
    },
    {
      q: 'Are my AI photos/messages used to train models?',
      a:
        'No. Data sent to Anthropic (Claude) is not used for model training, per our agreement with them. ' +
        'See the Privacy Policy for full details.',
    },
  ],
  contactHeadline: 'Direct contact',
  contactBody:
    'If you need help or want to report an issue, write to hometpm.app@outlook.com and include: device model, ' +
    'app version (Settings → About the app) and a short description of the problem. We usually reply within 1–2 business days.',
};

// ---------------------------------------------------------------------------
// Locale helper — returns the correct copy based on the i18n language.
// ---------------------------------------------------------------------------
export function pickLocale<T>(lang: string, it: T, en: T): T {
  return (lang || 'it').toLowerCase().startsWith('it') ? it : en;
}
