"""
Public HTML legal pages served DIRECTLY from FastAPI at the root of the
production domain. These bypass the /api/* prefix (and the auth middleware)
so the URLs are reachable by:
  • Apple App Review (they NEED functional links per guideline 3.1.2(c))
  • Regular browsers with no login
  • Any HTTP client (curl, Postman, etc.)

Design constraints:
  • Zero external dependencies at runtime — pure HTML + inline CSS.
  • Content mirrors the in-app legal copy (Italian + English) so App Review
    sees exactly what the user sees inside the app.
  • Content-Language switches via ?lang=en query param; default is Italian.
  • Simple typography, brand-consistent (green accent), fully accessible.

Mount at server.py:
    from legal_pages import legal_router
    app.include_router(legal_router)   # root-level, NO /api prefix

Routes:
  GET /privacy   → Privacy Policy page
  GET /terms     → Terms of Use page
  GET /support   → Support / contact page
  GET /          → Landing that lists the above + App Store CTA
"""
from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse

legal_router = APIRouter(tags=["public-legal"])


# ---------------------------------------------------------------------------
# CSS — kept inline to avoid needing a static-file mount. Small footprint.
# ---------------------------------------------------------------------------
_CSS = """
:root {
  --brand: #248A59;
  --brand-dk: #19643F;
  --ink: #0F1614;
  --ink-2: #4A5450;
  --paper: #FAFAF7;
  --paper-2: #F1EFE8;
  --border: rgba(15,22,20,.08);
  --radius: 14px;
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--paper); color: var(--ink);
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  line-height: 1.55; }
header { background: linear-gradient(180deg, #FFF, var(--paper)); border-bottom: 1px solid var(--border);
  padding: 20px 24px; position: sticky; top: 0; z-index: 10; backdrop-filter: blur(8px); }
.brandbar { max-width: 780px; margin: 0 auto; display: flex; align-items: center; justify-content: space-between; }
.brandlogo { display: flex; align-items: center; gap: 12px; text-decoration: none; color: inherit; }
.brandbadge { width: 40px; height: 40px; border-radius: 10px; background: var(--brand);
  display: grid; place-items: center; color: #fff; font-weight: 900; font-size: 20px; letter-spacing: -1px; }
.brandname { font-weight: 900; letter-spacing: -0.5px; font-size: 20px; }
.langswitch { display: flex; gap: 6px; }
.langswitch a { text-decoration: none; color: var(--ink-2); font-size: 13px; padding: 6px 10px;
  border-radius: 999px; border: 1px solid var(--border); }
.langswitch a.active { background: var(--brand); color: #fff; border-color: var(--brand); }
main { max-width: 780px; margin: 0 auto; padding: 32px 24px 96px; }
h1 { font-size: 34px; letter-spacing: -1px; margin: 0 0 4px; }
.meta { color: var(--ink-2); font-size: 14px; margin-bottom: 32px; }
h2 { font-size: 20px; letter-spacing: -0.3px; color: var(--brand-dk); margin: 28px 0 8px; }
p, li { font-size: 15px; color: var(--ink); }
p { margin: 0 0 12px; }
.section { background: #fff; border: 1px solid var(--border); border-radius: var(--radius);
  padding: 20px 22px; margin-bottom: 12px; box-shadow: 0 1px 2px rgba(0,0,0,0.02); }
.section p { white-space: pre-wrap; }
a { color: var(--brand-dk); text-decoration: underline; text-underline-offset: 2px; }
a:hover { color: var(--brand); }
footer { max-width: 780px; margin: 0 auto; padding: 24px; color: var(--ink-2); font-size: 13px;
  text-align: center; border-top: 1px solid var(--border); }
.landing-hero { text-align: center; padding: 48px 24px 24px; }
.landing-hero h1 { font-size: 44px; }
.landing-hero p { font-size: 17px; color: var(--ink-2); }
.landing-links { display: grid; gap: 12px; grid-template-columns: 1fr; padding: 20px 0; }
@media (min-width: 600px) { .landing-links { grid-template-columns: 1fr 1fr 1fr; } }
.landing-link { background: #fff; border: 1px solid var(--border); border-radius: var(--radius);
  padding: 20px; text-decoration: none; color: inherit; display: block; transition: transform .15s ease; }
.landing-link:hover { transform: translateY(-2px); border-color: var(--brand); }
.landing-link .kicker { color: var(--brand); font-size: 12px; letter-spacing: 1.5px; font-weight: 700;
  text-transform: uppercase; }
.landing-link .title { font-size: 18px; font-weight: 800; margin-top: 6px; }
.landing-link .desc { font-size: 13px; color: var(--ink-2); margin-top: 4px; }
"""


def _shell(title: str, body_html: str, lang: str = "it") -> str:
    """Wrap page content in the shared HTML shell (header + footer + CSS)."""
    it_url_privacy = "/privacy"; it_url_terms = "/terms"; it_url_support = "/support"
    active_it = 'class="active"' if lang == "it" else ""
    active_en = 'class="active"' if lang == "en" else ""
    year = 2026
    return f"""<!DOCTYPE html>
<html lang="{lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{title} · HomeTPM</title>
  <style>{_CSS}</style>
</head>
<body>
  <header>
    <div class="brandbar">
      <a class="brandlogo" href="/">
        <div class="brandbadge">H</div>
        <div class="brandname">HomeTPM</div>
      </a>
      <div class="langswitch">
        <a href="?lang=it" {active_it}>IT</a>
        <a href="?lang=en" {active_en}>EN</a>
      </div>
    </div>
  </header>
  <main>
    {body_html}
  </main>
  <footer>
    © {year} HomeTPM · Dario Pometti · <a href="mailto:hometpm.app@outlook.com">hometpm.app@outlook.com</a><br/>
    <a href="{it_url_privacy}">Privacy</a> · <a href="{it_url_terms}">Terms</a> · <a href="{it_url_support}">Support</a>
  </footer>
</body></html>"""


# ---------------------------------------------------------------------------
# CONTENT — kept as Python strings for zero-runtime overhead. Mirrors
# /app/frontend/src/legal/content.ts. Update BOTH files when the copy changes.
# ---------------------------------------------------------------------------

_UPDATED_ISO = "2026-08-14"

PRIVACY_IT_SECTIONS = [
    ("1. Titolare del trattamento",
     "Il Titolare del trattamento è Dario Pometti (persona fisica, di seguito \"il Titolare\"), "
     "contattabile all'indirizzo hometpm.app@outlook.com. HomeTPM è un'applicazione mobile per la gestione "
     "domestica con il metodo Total Productive Maintenance."),
    ("2. Dati che trattiamo",
     "Trattiamo esclusivamente i dati necessari a fornire il servizio:\n\n"
     "• Identità: quando accedi tramite Sign in with Apple, riceviamo dall'Apple un identificativo pseudonimo "
     "stabile (campo `sub`). Non salviamo l'identificativo in chiaro: conserviamo esclusivamente un hash "
     "SHA-256 non reversibile. Non richiediamo né conserviamo il tuo nome o la tua email (l'app usa lo scope "
     "minimo di Apple).\n"
     "• Contenuti che inserisci tu: nomi di stanze, elettrodomestici, attività, note, foto opzionali per AI "
     "Vision, messaggi con l'AI Assistant, posizione della casa (solo se la inserisci).\n"
     "• Dati tecnici minimi: identificativo di dispositivo per RevenueCat, timestamp attività, versione app.\n"
     "• Dati di pagamento: gestiti esclusivamente da Apple. HomeTPM non riceve mai i dati della tua carta."),
    ("3. Finalità e base giuridica",
     "Trattiamo i dati per: (a) fornire le funzionalità dell'app; (b) sincronizzare i tuoi dati tra dispositivi "
     "collegati allo stesso account; (c) elaborare gli acquisti in-app tramite Apple; (d) fornire supporto. "
     "La base giuridica è l'esecuzione del contratto (uso dell'app) e il consenso (funzionalità opzionali come AI Vision)."),
    ("4. Terze parti coinvolte",
     "• Apple Inc. — autenticazione (Sign in with Apple) ed elaborazione dei pagamenti in-app.\n"
     "• RevenueCat — gestione degli abbonamenti (elaborato secondo la sua Privacy Policy).\n"
     "• Anthropic — elaborazione delle conversazioni AI Assistant e AI Vision (elaborate secondo la sua Privacy Policy).\n"
     "• MongoDB Atlas — hosting del database in UE."),
    ("5. Conservazione ed eliminazione",
     "I dati sono conservati finché utilizzi l'app. Puoi eliminare l'account in qualsiasi momento dalle "
     "Impostazioni (→ \"Elimina il mio account\"). I backup vengono ruotati entro 30 giorni. Le conversazioni "
     "con l'AI Assistant sono conservate solo localmente sul tuo dispositivo e sul tuo account, e possono "
     "essere cancellate manualmente in qualsiasi momento."),
    ("6. Trasferimenti internazionali",
     "Alcuni servizi terzi (Apple, RevenueCat, Anthropic) possono trasferire dati fuori dallo Spazio Economico "
     "Europeo. Tali trasferimenti avvengono in conformità con le Standard Contractual Clauses della Commissione Europea."),
    ("7. I tuoi diritti",
     "Ai sensi del GDPR hai diritto di: accesso, rettifica, cancellazione, limitazione, portabilità, opposizione "
     "e reclamo all'autorità di controllo (in Italia: Garante Privacy). Per esercitare questi diritti scrivi a "
     "hometpm.app@outlook.com."),
    ("8. Sicurezza",
     "Utilizziamo cifratura in transito (TLS 1.2+) e a riposo (AES-256). I token di autenticazione sono conservati "
     "nel Keychain iOS del tuo dispositivo. Le password non esistono in HomeTPM (usiamo esclusivamente Sign in with Apple)."),
    ("9. Contatti",
     "Email: hometpm.app@outlook.com\nTitolare: Dario Pometti"),
]

PRIVACY_EN_SECTIONS = [
    ("1. Data controller",
     "The data controller is Dario Pometti (natural person, hereinafter \"the Provider\"), reachable at "
     "hometpm.app@outlook.com. HomeTPM is a mobile application for home management using the Total Productive "
     "Maintenance method."),
    ("2. Data we process",
     "We only process the data required to deliver the service:\n\n"
     "• Identity: when you sign in via Sign in with Apple, we receive Apple's stable pseudonymous identifier "
     "(`sub` claim). We do not store the identifier in clear text: we keep only a non-reversible SHA-256 hash. "
     "We do NOT request or store your name or email (the app uses Apple's minimum scope).\n"
     "• Content you provide: room names, appliances, tasks, notes, optional photos for AI Vision, AI Assistant "
     "messages, home location (only if you provide it).\n"
     "• Minimum technical data: device identifier for RevenueCat, activity timestamps, app version.\n"
     "• Payment data: handled exclusively by Apple. HomeTPM never receives your card data."),
    ("3. Purposes and legal basis",
     "We process data to: (a) provide the app's features; (b) sync your data across devices linked to the same "
     "account; (c) process in-app purchases via Apple; (d) provide support. The legal basis is contract performance "
     "(use of the app) and consent (optional features such as AI Vision)."),
    ("4. Third parties involved",
     "• Apple Inc. — authentication (Sign in with Apple) and in-app payment processing.\n"
     "• RevenueCat — subscription management (processed per its Privacy Policy).\n"
     "• Anthropic — AI Assistant and AI Vision conversation processing (processed per its Privacy Policy).\n"
     "• MongoDB Atlas — database hosting in the EU."),
    ("5. Retention and deletion",
     "Data is kept as long as you use the app. You can delete your account at any time from Settings "
     "(→ \"Delete my account\"). Backups rotate within 30 days. AI Assistant conversations are kept only on "
     "your device and your account, and can be cleared manually at any time."),
    ("6. International transfers",
     "Some third parties (Apple, RevenueCat, Anthropic) may transfer data outside the European Economic Area. "
     "Such transfers occur under the European Commission's Standard Contractual Clauses."),
    ("7. Your rights",
     "Under GDPR you have the right to: access, rectification, erasure, restriction, portability, objection "
     "and complaint to a supervisory authority (Italy: Garante Privacy). To exercise these rights write to "
     "hometpm.app@outlook.com."),
    ("8. Security",
     "We use TLS 1.2+ encryption in transit and AES-256 encryption at rest. Authentication tokens are stored "
     "in the iOS Keychain on your device. Passwords do not exist in HomeTPM (we use Sign in with Apple only)."),
    ("9. Contact",
     "Email: hometpm.app@outlook.com\nProvider: Dario Pometti"),
]

TERMS_IT_SECTIONS = [
    ("1. Titolare e oggetto del contratto",
     "HomeTPM è un'applicazione mobile fornita da Dario Pometti (persona fisica, di seguito \"il Titolare\"), "
     "contattabile all'indirizzo hometpm.app@outlook.com. L'uso dell'app costituisce accettazione integrale dei "
     "presenti Termini d'uso."),
    ("2. Licenza d'uso",
     "Il Titolare concede all'utente una licenza limitata, non esclusiva, non trasferibile e revocabile per "
     "installare e utilizzare HomeTPM su dispositivi Apple in conformità con l'Apple Standard End User License "
     "Agreement (EULA) — reperibile all'indirizzo https://www.apple.com/legal/internet-services/itunes/dev/stdeula/ "
     "— e con quanto stabilito da Apple Media Services Terms and Conditions. In caso di conflitto, prevale "
     "l'EULA Apple limitatamente alla distribuzione tramite App Store."),
    ("3. Account e accesso",
     "L'accesso a HomeTPM avviene esclusivamente tramite Sign in with Apple. Non sono previsti account con "
     "email/password né registrazione manuale. Al primo accesso, HomeTPM crea automaticamente un account "
     "pseudonimo legato al tuo Apple ID (identificato da un hash SHA-256 non reversibile del campo `sub` "
     "fornito da Apple) e una \"Casa\" (Home) di default a te associata.\n\n"
     "• Non richiediamo né conserviamo il tuo nome o la tua email — usiamo lo scope minimo di Apple.\n"
     "• Access token e refresh token vengono salvati esclusivamente nel Keychain iOS del tuo dispositivo.\n"
     "• Sei l'unico proprietario (owner) della tua Home; gli altri utenti non possono accedere ai tuoi dati.\n"
     "• Puoi eliminare in qualsiasi momento l'account (con tutti i dati associati) da Impostazioni → \"Elimina il mio account\".\n"
     "• Se revochi Sign in with Apple da Impostazioni iOS → Apple ID → Sicurezza → App che usano il tuo Apple ID, "
     "l'account HomeTPM verrà chiuso e i dati eliminati alla successiva sincronizzazione."),
    ("4. Abbonamento HomeTPM Pro",
     "HomeTPM Pro è un abbonamento a pagamento con rinnovo automatico offerto nelle seguenti opzioni:\n"
     "• HomeTPM Pro Mensile (rinnovo mensile);\n"
     "• HomeTPM Pro Annuale (rinnovo annuale).\n\n"
     "Il prezzo, la valuta e la periodicità applicati sono quelli mostrati nell'app e nell'App Store al momento "
     "dell'acquisto e possono variare per Paese/regione secondo il listino Apple.\n\n"
     "Modalità di pagamento e rinnovo:\n"
     "• Il pagamento viene addebitato sull'Apple ID dell'utente al momento della conferma dell'acquisto.\n"
     "• Il rinnovo è automatico e viene addebitato entro 24 ore prima della scadenza del periodo in corso, "
     "salvo cancellazione preventiva.\n"
     "• L'utente può gestire l'abbonamento, modificarne il piano, disattivare il rinnovo automatico o cancellarlo "
     "in qualsiasi momento dalla pagina \"Abbonamenti\" del proprio Apple ID (Impostazioni iOS → Apple ID → Abbonamenti).\n"
     "• Il pulsante \"Gestisci abbonamento\" all'interno di HomeTPM apre la stessa pagina Apple.\n"
     "• La disattivazione del rinnovo automatico ha effetto al termine del periodo di fatturazione corrente.\n"
     "• Non sono previsti rimborsi per periodi già maturati salvo diverse disposizioni di legge o dell'App Store."),
    ("5. Rimborsi",
     "Le richieste di rimborso sono gestite esclusivamente da Apple secondo le proprie politiche, tramite "
     "reportaproblem.apple.com o dalla propria area Acquisti. Il Titolare non ha accesso ai dati di pagamento "
     "e non può emettere rimborsi direttamente."),
    ("6. Contenuti dell'utente",
     "L'utente resta unico titolare dei contenuti che inserisce in HomeTPM (nome stanze, elettrodomestici, "
     "note attività, foto AI Vision, messaggi AI Assistant). Il Titolare non rivendica proprietà su tali "
     "contenuti e li usa solo per fornire il servizio, come descritto nella Privacy Policy."),
    ("7. Uso corretto",
     "L'utente si impegna a non utilizzare HomeTPM per: (a) violare la legge; (b) danneggiare, disabilitare o "
     "compromettere il servizio; (c) trasmettere contenuti illegali o offensivi al modello AI; (d) tentare di "
     "accedere ai dati di altri utenti; (e) effettuare reverse engineering non consentito dal EULA Apple."),
    ("8. Limitazione di responsabilità",
     "HomeTPM è fornita \"as is\". Il Titolare non è responsabile per: (a) perdite di dati causate da malfunzionamenti "
     "del dispositivo; (b) inesattezze nei consigli dell'AI Assistant (che sono di natura informativa, non professionale); "
     "(c) indisponibilità temporanea di servizi terzi (Apple, Anthropic, RevenueCat). Nei limiti massimi consentiti "
     "dalla legge, la responsabilità del Titolare è limitata all'importo pagato dall'utente negli ultimi 12 mesi."),
    ("9. Modifiche ai Termini",
     "Il Titolare può modificare questi Termini con preavviso di 30 giorni comunicato in-app o via email. "
     "Le modifiche sono efficaci dal successivo primo accesso. L'uso continuato dopo la notifica costituisce accettazione."),
    ("10. Legge applicabile e foro competente",
     "I presenti Termini sono regolati dalla legge italiana. Per le controversie con consumatori si applica "
     "il foro del consumatore ai sensi del Codice del Consumo. Per gli utenti non consumatori è competente il "
     "Foro di Milano."),
    ("11. Contatti",
     "Email: hometpm.app@outlook.com"),
]

TERMS_EN_SECTIONS = [
    ("1. Provider and scope",
     "HomeTPM is a mobile application provided by Dario Pometti (natural person, hereinafter \"the Provider\"), "
     "reachable at hometpm.app@outlook.com. Using the app constitutes full acceptance of these Terms of Use."),
    ("2. Licence",
     "The Provider grants the user a limited, non-exclusive, non-transferable and revocable licence to install "
     "and use HomeTPM on Apple devices in compliance with Apple's Standard End User License Agreement (EULA) "
     "— available at https://www.apple.com/legal/internet-services/itunes/dev/stdeula/ — and the Apple Media "
     "Services Terms and Conditions. In case of conflict, the Apple EULA prevails with respect to App Store distribution."),
    ("3. Account and sign-in",
     "HomeTPM sign-in is available exclusively via Sign in with Apple. There are no email/password accounts and "
     "no manual registration. On first sign-in, HomeTPM automatically creates a pseudonymous account linked to "
     "your Apple ID (identified by a non-reversible SHA-256 hash of Apple's `sub` claim) and a default \"Home\" "
     "owned by you.\n\n"
     "• We do not request or store your name or email — the app uses Apple's minimum scope.\n"
     "• Access tokens and refresh tokens are stored exclusively in the iOS Keychain of your device.\n"
     "• You are the sole owner of your Home; other users cannot access your data (multi-tenant isolation).\n"
     "• You can delete the account (and all associated data) at any time from Settings → \"Delete my account\".\n"
     "• If you revoke Sign in with Apple from iOS Settings → Apple ID → Security → Apps using Apple ID, your "
     "HomeTPM account will be closed and data erased at the next sync."),
    ("4. HomeTPM Pro subscription",
     "HomeTPM Pro is a paid auto-renewable subscription available in the following options:\n"
     "• HomeTPM Pro Monthly (monthly renewal);\n"
     "• HomeTPM Pro Yearly (yearly renewal).\n\n"
     "The price, currency and periodicity applied are those displayed in the app and on the App Store at the "
     "time of purchase and may vary by country/region based on Apple's price schedule.\n\n"
     "Payment and renewal:\n"
     "• Payment is charged to the user's Apple ID upon confirmation of the purchase.\n"
     "• Renewal is automatic and charged within 24 hours before the end of the current period unless cancelled beforehand.\n"
     "• The user can manage, change plan, disable auto-renew or cancel the subscription at any time from the "
     "\"Subscriptions\" page of their Apple ID (iOS Settings → Apple ID → Subscriptions).\n"
     "• The \"Manage subscription\" button inside HomeTPM opens the same Apple page.\n"
     "• Disabling auto-renew takes effect at the end of the current billing period.\n"
     "• Refunds for already-billed periods are not provided except as required by law or by the App Store."),
    ("5. Refunds",
     "Refund requests are handled exclusively by Apple according to its policies, via reportaproblem.apple.com "
     "or from their Purchases page. The Provider has no access to payment data and cannot issue refunds directly."),
    ("6. User content",
     "The user remains the sole owner of the content they enter in HomeTPM (room names, appliances, task notes, "
     "AI Vision photos, AI Assistant messages). The Provider does not claim ownership of such content and uses "
     "it only to provide the service, as described in the Privacy Policy."),
    ("7. Fair use",
     "The user undertakes not to use HomeTPM to: (a) violate the law; (b) damage, disable or impair the service; "
     "(c) transmit illegal or offensive content to the AI model; (d) attempt to access other users' data; "
     "(e) perform reverse engineering not permitted by the Apple EULA."),
    ("8. Limitation of liability",
     "HomeTPM is provided \"as is\". The Provider is not liable for: (a) data loss due to device malfunctions; "
     "(b) inaccuracies in AI Assistant advice (which is informational, not professional); (c) temporary "
     "unavailability of third-party services (Apple, Anthropic, RevenueCat). To the maximum extent permitted by "
     "law, the Provider's liability is limited to the amount paid by the user in the last 12 months."),
    ("9. Changes to the Terms",
     "The Provider may change these Terms with 30-day notice via in-app or email. Changes are effective from "
     "the next sign-in. Continued use after notice constitutes acceptance."),
    ("10. Governing law and jurisdiction",
     "These Terms are governed by Italian law. For consumer disputes, the consumer forum applies under the "
     "Italian Consumer Code. For non-consumer users, the Court of Milan has exclusive jurisdiction."),
    ("11. Contact",
     "Email: hometpm.app@outlook.com"),
]

SUPPORT_IT = [
    ("Contatto principale",
     "Per assistenza scrivi a hometpm.app@outlook.com. Rispondiamo entro 24-48 ore lavorative."),
    ("Come cancellare un abbonamento",
     "Gli abbonamenti sono gestiti direttamente dal tuo Apple ID. Vai in Impostazioni iPhone → tocca il tuo "
     "nome → \"Abbonamenti\" e seleziona HomeTPM. Puoi disattivare il rinnovo automatico in qualsiasi momento."),
    ("Come richiedere un rimborso",
     "I rimborsi sono gestiti da Apple. Vai su reportaproblem.apple.com, accedi con il tuo Apple ID, seleziona "
     "l'acquisto HomeTPM e segui la procedura di rimborso."),
    ("Ripristina acquisti",
     "Se hai reinstallato HomeTPM o cambiato dispositivo: apri l'app → Impostazioni → Premium → \"Ripristina "
     "acquisti\". Assicurati di aver effettuato l'accesso con lo stesso Apple ID usato all'acquisto originale."),
    ("Elimina il mio account",
     "Impostazioni → \"Elimina il mio account\": rimuoveremo tutti i dati dai nostri server. L'azione è irreversibile."),
    ("Segnala un problema",
     "Descrivi il problema in dettaglio via email (versione app, modello iPhone, versione iOS, passaggi per "
     "riprodurre il bug) e allega uno screenshot se possibile."),
]

SUPPORT_EN = [
    ("Main contact",
     "For assistance write to hometpm.app@outlook.com. We reply within 24-48 business hours."),
    ("How to cancel a subscription",
     "Subscriptions are managed directly through your Apple ID. Go to iPhone Settings → tap your name → "
     "\"Subscriptions\" and pick HomeTPM. You can disable auto-renew at any time."),
    ("How to request a refund",
     "Refunds are handled by Apple. Go to reportaproblem.apple.com, sign in with your Apple ID, select your "
     "HomeTPM purchase and follow the refund flow."),
    ("Restore purchases",
     "If you reinstalled HomeTPM or changed device: open the app → Settings → Premium → \"Restore purchases\". "
     "Make sure you are signed in with the same Apple ID used at the original purchase."),
    ("Delete my account",
     "Settings → \"Delete my account\": we will remove all your data from our servers. The action is irreversible."),
    ("Report an issue",
     "Describe the issue in detail via email (app version, iPhone model, iOS version, steps to reproduce) and "
     "attach a screenshot if possible."),
]


def _render_sections(title: str, sections, updated: str) -> str:
    body = [f'<h1>{title}</h1>', f'<div class="meta">Last updated · Ultimo aggiornamento: {updated}</div>']
    for h, p in sections:
        body.append('<section class="section">')
        body.append(f'<h2>{h}</h2>')
        body.append(f'<p>{p}</p>')
        body.append('</section>')
    return "\n".join(body)


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


def _lang(request: Request) -> str:
    q = (request.query_params.get("lang") or "").lower()
    if q in ("en", "it"):
        return q
    # Fall back to Accept-Language header, else Italian.
    hdr = (request.headers.get("accept-language") or "").lower()
    return "en" if hdr.startswith("en") else "it"


@legal_router.get("/", response_class=HTMLResponse)
async def landing(request: Request) -> HTMLResponse:
    lang = _lang(request)
    is_it = lang == "it"
    body = f"""
    <div class="landing-hero">
      <h1>HomeTPM</h1>
      <p>{'La casa che si prende cura di sé.' if is_it else 'The home that takes care of itself.'}</p>
    </div>
    <div class="landing-links">
      <a class="landing-link" href="/privacy?lang={lang}">
        <div class="kicker">{'DOCUMENTO LEGALE' if is_it else 'LEGAL'}</div>
        <div class="title">Privacy Policy</div>
        <div class="desc">{'Come trattiamo i tuoi dati (GDPR)' if is_it else 'How we handle your data (GDPR)'}</div>
      </a>
      <a class="landing-link" href="/terms?lang={lang}">
        <div class="kicker">{'DOCUMENTO LEGALE' if is_it else 'LEGAL'}</div>
        <div class="title">{"Termini d'uso" if is_it else 'Terms of Use'}</div>
        <div class="desc">{'Licenza + abbonamenti Pro' if is_it else 'Licence + Pro subscriptions'}</div>
      </a>
      <a class="landing-link" href="/support?lang={lang}">
        <div class="kicker">{'ASSISTENZA' if is_it else 'SUPPORT'}</div>
        <div class="title">Support</div>
        <div class="desc">{'Contatto, rimborsi, FAQ' if is_it else 'Contact, refunds, FAQ'}</div>
      </a>
    </div>
    """
    return HTMLResponse(_shell("HomeTPM", body, lang=lang))


@legal_router.get("/privacy", response_class=HTMLResponse)
async def privacy(request: Request) -> HTMLResponse:
    lang = _lang(request)
    sections = PRIVACY_IT_SECTIONS if lang == "it" else PRIVACY_EN_SECTIONS
    title = "Privacy Policy"
    body = _render_sections(title, sections, _UPDATED_ISO)
    return HTMLResponse(_shell(title, body, lang=lang))


@legal_router.get("/terms", response_class=HTMLResponse)
async def terms(request: Request) -> HTMLResponse:
    lang = _lang(request)
    sections = TERMS_IT_SECTIONS if lang == "it" else TERMS_EN_SECTIONS
    title = "Termini d'uso" if lang == "it" else "Terms of Use"
    body = _render_sections(title, sections, _UPDATED_ISO)
    return HTMLResponse(_shell(title, body, lang=lang))


@legal_router.get("/support", response_class=HTMLResponse)
async def support(request: Request) -> HTMLResponse:
    lang = _lang(request)
    sections = SUPPORT_IT if lang == "it" else SUPPORT_EN
    title = "Support"
    body = _render_sections(title, sections, _UPDATED_ISO)
    return HTMLResponse(_shell(title, body, lang=lang))
