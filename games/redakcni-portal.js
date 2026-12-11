window.GAME_CONFIG = {
  gameId: 'redakcni_portal', // Must match the gameId used in backend & admin map
  title: 'Novinářský informační systém',
  icon: '📰',
  story: 'MIMOŘÁDNÁ ZPRÁVA! Teplice se jmenují podle tepla, ale dostali jsme tip, že v ulicích je ve skutečnosti zima. Váš novinářský štáb vyráží do terénu, aby tuhle mrazivou kauzu vyšetřil a posbíral materiál do mimořádného vydání. Před natáčením, nahráváním či focením cizích lidí si vždy slušně vyžádejte souhlas! Fotky, videa i audio se ukládají přímo v telefonu – odešlete je hromadně až v cíli na Wi-Fi.',

  // Optional game-specific text overrides
  texts: {
    loginHint: 'Zaregistrujte svůj redakční štáb před startem. Pokud se vám v mrazu vybije mobil, přihlaste se stejným loginem na jiném zařízení.',
    uploadWarningNote: 'Doporučujeme odesílat nasbírané reportáže až v redakci na základně přes Wi-Fi.'
  },

  tasks: [
    {
      id: 'kauza_zimnice',
      title: '1. Hlavní reportáž: Proč je v Teplicích zima?',
      description: 'Každé mimořádné vydání potřebuje pořádnou titulní stranu! Vymyslete chytlavý titulek, vlastní investigativní teorii, proč je v Teplicích zima (a měly by se přejmenovat na Zimnice), a vyfoťte titulní fotku celého štábu v „mrazivé“ póze na nějakém typickém teplickém místě.',
      inputs: [
        { id: 'titulek', type: 'text', label: 'Hlavní titulek na titulní stranu', placeholder: 'Např. ŠOK! Teplice? Spíš Zimnice!' },
        { id: 'teorie', type: 'text', label: 'Vaše teorie, proč je tu zima', placeholder: 'Kdo nebo co ukradl Teplicím teplo?' },
        { id: 'titulni_foto', type: 'photo', label: 'Titulní fotka štábu do novin' }
      ]
    },
    {
      id: 'vyjadreni_urednika',
      title: '2. Oficiální stanovisko městského pracovníka',
      description: 'Skuteční novináři se ptají přímo u zdroje. Pokuste se získat vyjádření městského úředníka nebo pracovníka městské instituce (např. magistrát, infocentrum, knihovna, městská policie) k tomu, proč je v Teplicích zima a co s tím město plánuje dělat. Buďte zdvořilí a před nahráváním či focením si vždy vyžádejte souhlas.',
      inputs: [
        {
          id: 'urednik_info',
          type: 'multi_text',
          fields: [
            'Kdo se vyjádřil (úřad / funkce)',
            'Hlavní vyjádření nebo přímá citace'
          ]
        },
        { id: 'urednik_media', type: 'media', multiple: true, label: 'Záznam z rozhovoru (audio, video nebo fotka – pouze se souhlasem)' }
      ]
    },
    {
      id: 'pametnik_zima',
      title: '3. Z archivu pamětníků: Největší zima v Teplicích',
      description: 'Najděte místního pamětníka a zeptejte se ho na největší zimu, jakou kdy v Teplicích zažil. Kdy to bylo, kolik bylo stupňů a jak se lidé tenkrát zahřívali? Před natáčením nebo nahráváním zvuku si vždy vyžádejte souhlas.',
      inputs: [
        {
          id: 'pametnik_text',
          type: 'multi_text',
          fields: [
            'Kdy byla největší zima (rok / období)',
            'Co pamětník vyprávěl (krátké shrnutí)'
          ]
        },
        { id: 'pametnik_media', type: 'media', label: 'Audio, video nebo fotka s pamětníkem (se souhlasem)' }
      ]
    },
    {
      id: 'poulicni_anketa',
      title: '4. Velká pouliční anketa: Teplice, nebo Zimnice?',
      description: 'Oslovte co nejvíce kolemjdoucích s anketní otázkou: „Měly by se Teplice v zimě přejmenovat na Zimnice?“ Čím více lidí do ankety zapojíte, tím více bodů redakce získá! Výsledky pečlivě zapište a přiložte důkazy z terénu (fotku čárkovacího archu, krátké hlasovky nebo videa respondentů se souhlasem).',
      inputs: [
        {
          id: 'anketa_vysledky',
          type: 'multi_text',
          fields: [
            'Celkový počet oslovených lidí',
            'Počet hlasů PRO „Zimnice“',
            'Počet hlasů PROTI (zůstat u Teplic)',
            'Nejzajímavější nebo nejvtipnější odpověď'
          ]
        },
        { id: 'anketa_dukazy', type: 'media', label: 'Důkazy z ankety (fotky archu, klipy či hlasovky respondentů)', maxSeconds: 30 }
      ]
    },
    {
      id: 'venkovni_teplomery',
      title: '5. Teploměrová mapa a pocitová teplota',
      description: 'Zmapujte mráz po celém městě! Najděte co nejvíce venkovních teploměrů (na lékárnách, úřadech, domech, zastávkách či v lázních) a každý vyfoťte tak, aby byla vidět naměřená teplota. Můžete vyfotit i jiné důkazy zimy (sníh, rampouchy, mrznoucí lidi, ...)',
      inputs: [
        {
          id: 'teplomery_prehled',
          type: 'multi_text',
          fields: [
            'Jak byste zhodnotili pocitovou teplotu v Teplicích?',
            'Kde byla největší zima?'
          ]
        },
        { id: 'teplomery_fotky', type: 'photo', multiple: true, label: 'Fotky všech nalezených venkovních teploměrů a důkazů zimy' }
      ]
    },
    {
      id: 'videorozhovor',
      title: '6. Exkluzivní videorozhovor z terénu',
      description: 'Natočte krátký televizní videorozhovor s místním obyvatelem (nebo zajímavou osobností z ulic Teplic) o zimě ve městě – jak ji zvládá, co má na zimních Teplicích rád a kde se nejlíp zahřát. Od každého, koho budete natáčet, si musíte předem vyžádat souhlas!',
      inputs: [
        { id: 'rozhovor_video', type: 'video', label: 'Videorozhovor s místním obyvatelem (max 60 s)', maxSeconds: 60 },
        { id: 'rozhovor_popisek', type: 'text', label: 'Koho jste vyzpovídali a co zaznělo nejzajímavějšího', placeholder: 'Krátký redakční popisek pod video' }
      ]
    },
    {
      id: 'predpoved_pocasi',
      title: '7. Předpověď počasí pro Teplice',
      description: 'Vžijte se do role meteorologa a natočte živou předpověď počasí přímo z teplických ulic! Fantazii se meze nekladou – využijte nakreslenou mapu, rekvizity, reportéra „ve vánici“ nebo speciální výstrahu před mrazem.',
      inputs: [
        { id: 'predpoved_video', type: 'video', label: 'Video předpovědi počasí (max 45 s)', maxSeconds: 45 }
      ]
    },
    {
      id: 'krizovka_lustenka',
      title: '8. Redakční křížovka nebo luštěnka',
      description: 'Žádné pořádné noviny se neobejdou bez zábavní stránky! Vytvořte vlastní originální křížovku, osmisměrku, rébus nebo jinou luštěnku na téma zima a Teplice (Zimnice). Nakreslete ji čitelně na papír a vyfoťte ji, nebo nám ji dejte na základně.',
      inputs: [
        { id: 'lustenka_fotky', type: 'photo', multiple: true, label: 'Fotky luštěnky' }
      ]
    },
    {
      id: 'koutek_vtipu',
      title: '9. Koutek humoru (Vtipy)',
      description: 'Zahřejte čtenáře pořádnou dávkou humoru! Vymyslete nebo sežeňte nejlepší vtipy o zimě, mrazu či Teplicích. Kdo chce bonusové body, může navíc nakreslit komiksový vtip nebo vtip skvěle odvyprávět na video či audio.',
      inputs: [
        { id: 'vtipy_text', type: 'text', multiple: true, label: 'Vtip', placeholder: 'text vtipu...' },
        { id: 'vtipy_media', type: 'media', multiple: true, label: 'Volitelně: kreslený vtip (foto) nebo vyprávění vtipu (audio/video)' }
      ]
    }
  ]
};
