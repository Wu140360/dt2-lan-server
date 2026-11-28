  // ---- Profiles ----
  function item(id, count, location) { return { ItemID: id, Count: count, Rank: 1, Location: location, IsNew: false }; }
  // Same starting inventory the client uses in UserStorage.SetDefault().
  function newUserProfile() {
    return {
      Data: { Money: 500, Gold: 10, UserData: { PlayerExperience: 0, PlayerSpentRealMoney: false } },
      Hideout: {
        Medic: { RankInfo: { Rank: 1 } }, Gunsmith: { RankInfo: { Rank: 1 } },
        Engineer: { RankInfo: { Rank: 1 } }, Smuggler: { RankInfo: { Rank: 1 } },
        Tech: { RankInfo: { Rank: 1 } }
      },
      Storage: {
        Items: [
          item('Weapon.CZ75', 1, 'Equip.Weapons.1'),
          item('Weapon.Wrench', 1, 'Equip.Weapons.2'),
          item('Blueprint.Weapon.CZ75', 4, 'Library'),
          item('Blueprint.Weapon.Wrench', 4, 'Library')
        ]
      }
    };
  }
  function storageItems(u) {
    u.user.Storage = u.user.Storage || { Items: [] };
    return u.user.Storage.Items;
  }
  function equippedItems(u) {
    return storageItems(u).filter(function (it) { return /^Equip\./.test(it.Location); });
  }