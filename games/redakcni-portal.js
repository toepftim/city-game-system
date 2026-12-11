window.GAME_CONFIG = {
  gameId: 'redakcni_portal', // Must match the gameId used in backend & admin map
  title: 'Redakční portál',
  icon: '🧭',
  story: 'Teplice se jmenují jako by tam bylo teplo ale teď je tam zima. To není v pořádku! Fotky i videa se ukládají přímo v telefonu – odešlete je hromadně až v cíli na Wi-Fi.',

  // Optional game-specific text overrides
  texts: {
    loginHint: 'Zaregistrujte svůj tým před startem. Pokud se vám vybije mobil, přihlaste se stejným loginem na jiném zařízení.',
    uploadWarningNote: 'Doporučujeme odesílat média až na základně přes Wi-Fi.'
  },

  tasks: [
    {
      id: 'ukol_1',
      title: '1. Rozhovor s místním obyvatelem',
      description: 'Najděte místního obyvatele který bude ochotný na video odpovědět na otázky týkající se zimy v teplicích. Od každého koho budete natáčet si musíte vyžádat souhlas!',
      inputs: [
        { id: 'rozhovor', type: 'video', label: 'Rozhovor s místním' }
      ]
    },
    {
      id: 'ukol_2',
      title: '2. Pocitová teplota',
      description: 'Určete pocitovou teplotu na několika místech.',
      inputs: [
        { id: 'poc_tep', type: 'text', label: 'Pocitová teplota' }
      ]
    }
  ]
};
