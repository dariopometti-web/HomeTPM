"""
One-shot i18n patch — Aggiunge le traduzioni IT/EN mancanti per:
  - 16 nuovi preset maintenance (v1.1)
  - 25 checklist incomplete
  - 3 checklist keys pantry_* (ROOM_TASK_PRESETS kitchen)

NON invasivo: aggiunge solo chiavi, non rimuove nulla, preserva l'ordine
esistente. Idempotente — rieseguibile senza duplicare.

Uso: `python -m tests._i18n_patch_localization`
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FRONTEND_LOCALES = ROOT / 'frontend' / 'src' / 'i18n' / 'locales'

# ── IT translations ───────────────────────────────────────────────────
IT_MAINTENANCE = {
    "check_ac_drainage": {"name": "Controlla lo scarico del climatizzatore", "checklist": [
        "Individua la linea di scarico", "Sciacqua con acqua tiepida", "Verifica assenza di perdite", "Verifica che la vaschetta sia asciutta"]},
    "check_washer_hoses": {"name": "Controlla i tubi della lavatrice", "checklist": [
        "Chiudi il rubinetto dell'acqua", "Ispeziona i tubi per crepe", "Stringi le connessioni", "Riapri il rubinetto"]},
    "clean_washer_gasket": {"name": "Pulisci la guarnizione della lavatrice", "checklist": [
        "Pulisci la guarnizione in gomma", "Lascia lo sportello aperto per asciugare"]},
    "clean_detergent_drawer": {"name": "Pulisci il cassetto detersivo", "checklist": [
        "Rimuovi il cassetto", "Strofina con acqua calda", "Asciuga e reinserisci"]},
    "clean_dryer_vent": {"name": "Pulisci il condotto dell'asciugatrice", "checklist": [
        "Stacca l'asciugatrice dalla presa", "Stacca il tubo di sfiato", "Aspira i residui di lanugine", "Ricollega e verifica il flusso d'aria"]},
    "check_fridge_seal": {"name": "Controlla la guarnizione dello sportello", "checklist": [
        "Ispeziona la guarnizione", "Pulisci la guarnizione con acqua saponata", "Prova la tenuta con una striscia di carta"]},
    "defrost_freezer": {"name": "Sbrina il congelatore", "checklist": [
        "Sposta il cibo in un contenitore fresco", "Stacca la spina", "Lascia sciogliere il ghiaccio", "Pulisci l'interno", "Riponi il cibo"]},
    "clean_oven_racks": {"name": "Pulizia profonda delle griglie del forno", "checklist": [
        "Rimuovi le griglie", "Immergi in acqua calda e sgrassante", "Strofina", "Sciacqua e asciuga"]},
    "check_oven_seal": {"name": "Controlla la guarnizione dello sportello del forno", "checklist": [
        "Ispeziona la guarnizione per danni", "Pulisci la guarnizione", "Prova la chiusura dello sportello"]},
    "descale_dishwasher": {"name": "Decalcifica la lavastoviglie", "checklist": [
        "Svuota la lavastoviglie", "Aggiungi decalcificante o aceto bianco", "Avvia un ciclo a caldo"]},
    "clean_spray_arms": {"name": "Pulisci i bracci irroratori", "checklist": [
        "Stacca i bracci irroratori", "Sciacqua gli ugelli sotto il rubinetto", "Rimonta saldamente"]},
    "clean_milk_frother": {"name": "Pulisci il montalatte", "checklist": [
        "Stacca il montalatte", "Lava con acqua calda saponata", "Sciacqua e ricollega"]},
    "empty_robot_bin": {"name": "Svuota e lava il contenitore polvere", "checklist": [
        "Rimuovi il contenitore polvere", "Svuota", "Sciacqua e asciuga", "Rimonta"]},
    "robot_full_maintenance": {"name": "Manutenzione completa robot aspirapolvere", "checklist": [
        "Pulisci la spazzola laterale e taglia eventuali capelli", "Pulisci sensori anti-caduta/paraurti con panno asciutto",
        "Libera le ruote motrici da capelli avvolti", "Lucida i contatti di ricarica del robot e della base",
        "Controllo visivo finale della spazzola principale"]},
    "dust_tv_ports": {"name": "Spolvera porte e retro TV", "checklist": [
        "Stacca la TV dalla presa", "Spolvera le porte con pennello morbido", "Pulisci il retro"]},
    "check_boiler_pressure": {"name": "Controlla la pressione della caldaia", "checklist": [
        "Leggi il manometro", "Rabbocca se sotto 1 bar", "Verifica assenza di perdite"]},
    "clean_hood_filter": {"name": "Lava il filtro della cappa", "checklist": [
        "Stacca il filtro", "Immergi in sgrassante", "Sciacqua e asciuga a fondo", "Rimonta"]},
    "degrease_hood": {"name": "Sgrassa la superficie della cappa", "checklist": [
        "Spruzza sgrassante", "Pulisci con microfibra", "Lucida asciugando"]},
    "replace_hood_carbon": {"name": "Sostituisci il filtro ai carboni", "checklist": [
        "Rimuovi il vecchio filtro ai carboni", "Inserisci quello nuovo", "Resetta l'indicatore filtro"]},
    "descale_kettle": {"name": "Decalcifica il bollitore", "checklist": [
        "Riempi a metà con acqua e decalcificante", "Porta a ebollizione", "Lascia agire 20 min", "Sciacqua due volte"]},
    "clean_microwave": {"name": "Pulisci l'interno del microonde", "checklist": [
        "Scalda una ciotola di acqua e limone per 3 min", "Pulisci l'interno con un panno", "Pulisci il piatto girevole"]},
    "clean_iron_soleplate": {"name": "Pulisci la piastra del ferro", "checklist": [
        "Stacca la spina e lascia raffreddare", "Pulisci con pasta di bicarbonato", "Sciacqua e asciuga"]},
    "descale_iron": {"name": "Decalcifica il ferro a vapore", "checklist": [
        "Riempi il serbatoio con soluzione decalcificante", "Avvia il ciclo autopulente", "Sciacqua il serbatoio"]},
    "empty_vacuum_bag": {"name": "Svuota sacco/contenitore aspirapolvere", "checklist": [
        "Stacca il contenitore polvere", "Svuota nel cestino", "Pulisci il contenitore", "Rimonta"]},
    "clean_vacuum_filter": {"name": "Lava il filtro dell'aspirapolvere", "checklist": [
        "Rimuovi il filtro", "Sciacqua sotto acqua", "Lascia asciugare completamente (24h)", "Rimonta"]},
    "clean_vacuum_brush": {"name": "Pulisci il rullo spazzola dell'aspirapolvere", "checklist": [
        "Stacca la spina", "Rimuovi il rullo spazzola", "Taglia via i capelli avvolti", "Rimonta"]},
    "clean_air_purifier_prefilter": {"name": "Aspira il pre-filtro del purificatore d'aria", "checklist": [
        "Spegni e stacca la spina", "Rimuovi il pre-filtro", "Aspira entrambi i lati", "Rimonta"]},
    "replace_air_purifier_hepa": {"name": "Sostituisci il filtro HEPA/carboni", "checklist": [
        "Ordina il ricambio compatibile", "Sostituisci il vecchio filtro con quello nuovo", "Resetta l'indicatore filtro"]},
    "clean_humidifier_tank": {"name": "Pulisci il serbatoio dell'umidificatore", "checklist": [
        "Svuota il serbatoio", "Lava con acqua calda saponata", "Sciacqua abbondantemente", "Riempi con acqua fresca"]},
    "descale_humidifier": {"name": "Decalcifica l'umidificatore", "checklist": [
        "Riempi con 50/50 acqua e aceto bianco", "Lascia agire 30 min", "Strofina delicatamente", "Sciacqua due volte"]},
    "empty_dehumidifier_tank": {"name": "Svuota il serbatoio del deumidificatore", "checklist": [
        "Estrai il serbatoio", "Svuota nello scarico", "Pulisci il bordo", "Rimonta finché non si aggancia"]},
    "clean_dehumidifier_filter": {"name": "Pulisci il filtro del deumidificatore", "checklist": [
        "Rimuovi il filtro", "Sciacqua sotto acqua tiepida", "Lascia asciugare all'aria", "Rimonta"]},
    "clean_heat_pump_filter": {"name": "Pulisci il filtro della pompa di calore", "checklist": [
        "Apri il pannello frontale", "Estrai il filtro", "Sciacqua e asciuga", "Rimonta"]},
    "heat_pump_pro_service": {"name": "Manutenzione annuale pompa di calore", "checklist": [
        "Prenota tecnico certificato", "Verifica la carica del refrigerante", "Conserva il rapporto di intervento"]},
    "refill_water_softener_salt": {"name": "Rifornisci il sale dell'addolcitore", "checklist": [
        "Controlla il livello del sale nel serbatoio", "Aggiungi pastiglie fino alla tacca", "Rompi eventuali croste di sale"]},
    "check_photovoltaic_output": {"name": "Controlla produzione fotovoltaico mensile", "checklist": [
        "Apri l'app installatore o il display dell'inverter", "Annota i kWh totali del mese", "Confronta con lo stesso mese dell'anno scorso"]},
    "clean_robot_mop_pad": {"name": "Pulisci il panno del robot lavapavimenti", "checklist": [
        "Stacca il panno usato", "Sciacqua o lava", "Asciuga all'aria", "Rimonta quando completamente asciutto"]},
    "descale_robot_water_tank": {"name": "Decalcifica il serbatoio del robot", "checklist": [
        "Svuota il serbatoio", "Riempi con soluzione decalcificante", "Lascia agire 15 min", "Sciacqua due volte"]},
    "sharpen_mower_blade": {"name": "Affila la lama del tosaerba", "checklist": [
        "Scollega alimentazione/candela", "Rimuovi la lama in sicurezza", "Affila o sostituisci", "Rimonta e stringi"]},
    "clean_mower_deck": {"name": "Pulisci il piatto del tosaerba", "checklist": [
        "Inclina il tosaerba in sicurezza (lato carburante in su)", "Raschia l'erba secca dal fondo", "Pulisci e lascia asciugare"]},
    "oil_trimmer_blade": {"name": "Oliare la lama del tagliasiepi", "checklist": [
        "Pulisci la lama", "Applica olio da macchina leggero", "Rimuovi l'eccesso"]},
}

IT_CHECKLIST = {
    "pantry_rotate_stock": "Porta gli articoli più vecchi davanti",
    "pantry_discard_expired": "Elimina tutto ciò che è scaduto",
    "pantry_note_restock": "Annota cosa devi ricomprare",
}

EN_MAINTENANCE = {
    "check_ac_drainage": {"name": "Check AC drainage", "checklist": ["Locate drain line", "Flush with warm water", "Check for leaks", "Verify tray is dry"]},
    "check_washer_hoses": {"name": "Check washer hoses", "checklist": ["Turn off water supply", "Inspect hoses for cracks", "Tighten connections", "Turn water back on"]},
    "clean_washer_gasket": {"name": "Wipe washer gasket", "checklist": ["Wipe the rubber gasket", "Leave the door open to dry"]},
    "clean_detergent_drawer": {"name": "Clean detergent drawer", "checklist": ["Remove the drawer", "Scrub with warm water", "Dry & reinstall"]},
    "clean_dryer_vent": {"name": "Clean dryer vent", "checklist": ["Unplug the dryer", "Detach vent hose", "Vacuum lint", "Reattach & verify airflow"]},
    "check_fridge_seal": {"name": "Check door seal", "checklist": ["Inspect gasket", "Clean seal with soapy water", "Test seal with paper strip"]},
    "defrost_freezer": {"name": "Defrost freezer", "checklist": ["Move food to cooler", "Unplug", "Let ice melt", "Wipe interior", "Restock"]},
    "clean_oven_racks": {"name": "Deep clean oven racks", "checklist": ["Remove racks", "Soak in warm water & degreaser", "Scrub", "Rinse and dry"]},
    "check_oven_seal": {"name": "Check oven door seal", "checklist": ["Inspect gasket for damage", "Wipe seal", "Test door closure"]},
    "descale_dishwasher": {"name": "Descale dishwasher", "checklist": ["Empty dishwasher", "Add descaler / white vinegar", "Run hot cycle"]},
    "clean_spray_arms": {"name": "Clean spray arms", "checklist": ["Detach spray arms", "Rinse nozzles under tap", "Reinstall firmly"]},
    "clean_milk_frother": {"name": "Clean milk frother", "checklist": ["Detach frother", "Wash with warm soapy water", "Rinse & reattach"]},
    "empty_robot_bin": {"name": "Empty & wash dust bin", "checklist": ["Remove dust bin", "Empty", "Rinse & dry", "Reinstall"]},
    "robot_full_maintenance": {"name": "Robot vacuum full maintenance", "checklist": [
        "Clean side brush and cut tangled hair", "Wipe drop / bumper / cliff sensors with dry cloth",
        "Free the drive wheels from wound-up hair", "Polish the charging contacts on the robot and dock",
        "Give the main brush a final visual check"]},
    "dust_tv_ports": {"name": "Dust ports & back", "checklist": ["Unplug TV", "Dust ports with soft brush", "Wipe back"]},
    "check_boiler_pressure": {"name": "Check boiler pressure", "checklist": ["Read pressure gauge", "Top up if below 1 bar", "Verify no leaks"]},
    "clean_hood_filter": {"name": "Wash range hood filter", "checklist": ["Detach filter", "Soak in degreaser", "Rinse & dry thoroughly", "Reinstall"]},
    "degrease_hood": {"name": "Degrease hood surface", "checklist": ["Spray degreaser", "Wipe with microfiber", "Buff dry"]},
    "replace_hood_carbon": {"name": "Replace carbon filter", "checklist": ["Remove old carbon filter", "Insert new one", "Reset filter indicator"]},
    "descale_kettle": {"name": "Descale kettle", "checklist": ["Fill halfway with water + descaler", "Boil", "Let sit 20 min", "Rinse twice"]},
    "clean_microwave": {"name": "Clean microwave interior", "checklist": ["Heat a bowl of lemon water for 3 min", "Wipe interior with cloth", "Clean turntable"]},
    "clean_iron_soleplate": {"name": "Clean iron soleplate", "checklist": ["Unplug & cool", "Wipe with baking soda paste", "Rinse & dry"]},
    "descale_iron": {"name": "Descale steam iron", "checklist": ["Fill tank with descaling solution", "Run self-clean cycle", "Rinse tank"]},
    "empty_vacuum_bag": {"name": "Empty vacuum bag / bin", "checklist": ["Detach dust container", "Empty into bin", "Wipe container", "Reattach"]},
    "clean_vacuum_filter": {"name": "Wash vacuum filter", "checklist": ["Remove filter", "Rinse under water", "Let fully dry (24h)", "Reinstall"]},
    "clean_vacuum_brush": {"name": "Clean vacuum brush roll", "checklist": ["Unplug", "Remove brush roll", "Cut away tangled hair", "Reinstall"]},
    "clean_air_purifier_prefilter": {"name": "Vacuum air purifier pre-filter", "checklist": ["Turn off and unplug", "Remove pre-filter", "Vacuum both sides", "Reinstall"]},
    "replace_air_purifier_hepa": {"name": "Replace HEPA / carbon filter", "checklist": ["Order matching replacement", "Swap old filter for new", "Reset filter indicator"]},
    "clean_humidifier_tank": {"name": "Clean humidifier tank", "checklist": ["Empty tank", "Wash with warm soapy water", "Rinse thoroughly", "Refill with fresh water"]},
    "descale_humidifier": {"name": "Descale humidifier", "checklist": ["Fill with 50/50 water and white vinegar", "Let sit 30 min", "Scrub gently", "Rinse twice"]},
    "empty_dehumidifier_tank": {"name": "Empty dehumidifier tank", "checklist": ["Slide tank out", "Empty into drain", "Wipe rim", "Reinsert until it clicks"]},
    "clean_dehumidifier_filter": {"name": "Clean dehumidifier filter", "checklist": ["Remove filter", "Rinse under lukewarm water", "Let air-dry", "Reinstall"]},
    "clean_heat_pump_filter": {"name": "Clean heat pump filter", "checklist": ["Open front panel", "Slide filter out", "Rinse and dry", "Reinstall"]},
    "heat_pump_pro_service": {"name": "Annual heat pump service", "checklist": ["Book certified technician", "Confirm refrigerant charge", "Store service report"]},
    "refill_water_softener_salt": {"name": "Refill softener salt", "checklist": ["Check salt level in the brine tank", "Add pellets up to the fill line", "Break up any salt bridge"]},
    "check_photovoltaic_output": {"name": "Check PV monthly output", "checklist": ["Open installer app or inverter display", "Note total kWh for the month", "Compare with the same month last year"]},
    "clean_robot_mop_pad": {"name": "Clean robot mop pad", "checklist": ["Detach used pad", "Rinse or wash", "Air dry", "Reattach when fully dry"]},
    "descale_robot_water_tank": {"name": "Descale mop water tank", "checklist": ["Empty tank", "Fill with descaling solution", "Let sit 15 min", "Rinse twice"]},
    "sharpen_mower_blade": {"name": "Sharpen mower blade", "checklist": ["Disconnect power/spark plug", "Remove blade safely", "Sharpen or replace", "Reinstall and torque"]},
    "clean_mower_deck": {"name": "Clean mower deck", "checklist": ["Tip the mower safely (fuel side up)", "Scrape dried grass from underside", "Wipe and let dry"]},
    "oil_trimmer_blade": {"name": "Oil hedge trimmer blade", "checklist": ["Wipe blade clean", "Apply light machine oil", "Wipe off excess"]},
}

EN_CHECKLIST = {
    "pantry_rotate_stock": "Bring older items to the front",
    "pantry_discard_expired": "Discard anything past its date",
    "pantry_note_restock": "Note what to restock",
}


def patch(locale: str, maintenance_patch, checklist_patch):
    p = FRONTEND_LOCALES / f'{locale}.json'
    with open(p, 'r') as f: d = json.load(f)
    presets = d.setdefault('presets', {})
    ma = presets.setdefault('maintenance', {})
    ck = presets.setdefault('checklist', {})
    added_m = 0; updated_m = 0
    for key, entry in maintenance_patch.items():
        cur = ma.get(key)
        if cur is None:
            ma[key] = {'name': entry['name'], 'checklist': entry['checklist']}
            added_m += 1
        else:
            # keep existing name if present, but always refresh checklist if incomplete
            if 'name' not in cur:
                cur['name'] = entry['name']
            if 'checklist' not in cur or not isinstance(cur.get('checklist'), list) \
               or len(cur.get('checklist', [])) != len(entry['checklist']):
                cur['checklist'] = entry['checklist']
                updated_m += 1
    added_c = 0
    for key, val in checklist_patch.items():
        if key not in ck:
            ck[key] = val
            added_c += 1
    with open(p, 'w') as f:
        json.dump(d, f, ensure_ascii=False, indent=2)
        f.write('\n')
    print(f'[{locale}] maintenance: +{added_m} new, ~{updated_m} updated checklist   checklist_flat: +{added_c}')


if __name__ == '__main__':
    patch('it', IT_MAINTENANCE, IT_CHECKLIST)
    patch('en', EN_MAINTENANCE, EN_CHECKLIST)
    print('Done.')
