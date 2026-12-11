window.GAME_CONFIG = {
  gameId: 'mestska_hra_2026', // Must match the gameId used in backend & admin map
  title: 'Tajemství Starého Města',
  icon: '🧭',
  story: 'Vítejte v terénu! Vaším úkolem je projít vytipovaná stanoviště, rozluštit šifry a zdokumentovat plnění úkolů. Fotky i videa se ukládají přímo v telefonu – odešlete je hromadně až v cíli na Wi-Fi.',

  // Optional game-specific text overrides
  texts: {
    loginHint: 'Zaregistrujte svůj tým před startem. Pokud se vám vybije mobil, přihlaste se stejným loginem na jiném zařízení.',
    uploadWarningNote: 'Doporučujeme odesílat média až na základně přes Wi-Fi.'
  },

  tasks: [
    {
      id: 'ukol_1',
      title: '1. Strážce věže',
      description: 'Najděte kamenný letopočet nad vstupem do věže a vyfoťte celý tým tak, aby byl nápis čitelný.',
      inputs: [
        { id: 'letopocet', type: 'text', label: 'Zjištěný letopočet', placeholder: 'Např. 1584' },
        { id: 'tym_foto', type: 'photo', label: 'Společná fotka týmu u nápisu' }
      ]
    },
    {
      id: 'ukol_2',
      title: '2. Tři indicie na náměstí',
      description: 'Prozkoumejte kašnu a okolní domy a doplňte všechny tři údaje.',
      inputs: [
        {
          id: 'indicie',
          type: 'multi_text',
          fields: [
            'Počet chrličů na kašně',
            'Barva dveří domu U Zlatého lva',
            'Číslo popisné radnice'
          ]
        }
      ]
    },
    {
      id: 'ukol_3',
      title: '3. Pouliční divadlo',
      description: 'Natočte krátkou 30sekundovou scénku znázorňující založení města.',
      inputs: [
        { id: 'scenk_video', type: 'video', label: 'Video scénky (max 30 s)', maxSeconds: 30 }
        // Optional audio & unlimited media examples:
        // { id: 'hlasovka', type: 'audio', label: 'Hlasový záznam (max 60 s)', maxSeconds: 60 },
        // { id: 'hlasovky', type: 'audio', multiple: true, label: 'Hlasové záznamy', maxSeconds: 60 },
        // { id: 'fotky', type: 'photo', multiple: true, label: 'Fotky ze stanoviště' },
        // { id: 'videa', type: 'video', multiple: true, label: 'Videa ze stanoviště', maxSeconds: 30 },
        // { id: 'media', type: 'media', label: 'Fotky, videa a audio (libovolný počet)', maxSeconds: 30 }
      ]
    }
  ]
};
