import { createContext, useContext } from 'react';

// Panelin içindeki parçaların paylaştığı şeyler: kök öğe, arama kutusu ve sağ tık menüsü açıcı.
export const FlyoutContext = createContext({
  rootRef: { current: null },
  searchRef: { current: null },
  openContextMenu: () => {},
});

export const useFlyoutContext = () => useContext(FlyoutContext);
