import type { CardLocale } from "./ha-locale";

/** User-visible card copy. Keep EN/FR pairs typed and covered by card-strings.test.ts (#352). */
export const CARD_STRINGS = {
  basemap: {
    neutral: { en: "No basemap", fr: "Aucun fond de carte" },
    unavailable: { en: "Basemap unavailable", fr: "Fond de carte indisponible" },
    scope: { en: "This affects only the background map.", fr: "Cela ne concerne que le fond de carte." },
    missingKey: {
      en: "{provider} needs an API key. Add it in the card settings.",
      fr: "{provider} nécessite une clé d’API. Ajoutez-la dans la configuration de la\u00a0carte.",
    },
    invalidUrl: {
      en: "The custom provider needs a valid tile URL in the card settings.",
      fr: "Le fournisseur personnalisé nécessite une URL de tuiles valide, à saisir dans la configuration de la\u00a0carte.",
    },
    unknownProvider: {
      en: "The tile provider is not recognized. Choose a supported provider in the card settings.",
      fr: "Fournisseur non reconnu. Choisissez un fournisseur pris en charge dans la configuration de la\u00a0carte.",
    },
    noResponse: {
      en: "The selected tile provider did not respond. Check its access and the card settings.",
      fr: "Le fournisseur de tuiles n’a pas répondu. Vérifiez votre accès à ce fournisseur et la configuration de la\u00a0carte.",
    },
    keyedTilesFailed: {
      en: "{provider} tiles could not be loaded. Check the API key in the card settings.",
      fr: "Échec du chargement des tuiles {provider}. Vérifiez la clé d’API dans la configuration de la\u00a0carte.",
    },
    nativeUnavailable: {
      en: "No basemap. Home Assistant tiles are unavailable.",
      fr: "Aucun fond de carte. Les tuiles Home Assistant ne sont pas disponibles.",
    },
    retry: { en: "Retry tiles", fr: "Réessayer" },
    partialTitle: { en: "Incomplete basemap", fr: "Fond de carte incomplet" },
    partial: { en: "Some map tiles could not load.", fr: "Certaines tuiles du fond de carte n’ont pas pu être chargées." },
  },
  fit: {
    localExplanation: {
      en: "Types excluded from local fit: {eventTypes}. This setting does not hide incidents.",
      fr: "Centrer les entités locales\u00a0: exclut {eventTypes}. Ce réglage ne masque pas les incidents.",
    },
    local: { en: "Fit local", fr: "Cadrer la vue locale" },
    allCompact: { en: "Fit all", fr: "Cadrer toutes les entités" },
    allCentre: { en: "Centre all", fr: "Centrer toutes les entités" },
    all: { en: "Fit all entities", fr: "Cadrer toutes les entités" },
    noGeometry: {
      en: "No eligible geometry; current view preserved. Use the all control.",
      fr: "Aucune géométrie locale admissible\u00a0; vue actuelle conservée. Utilisez le contrôle global.",
    },
    localGeometryUnavailable: { en: "No local geometry", fr: "Aucune géométrie locale" },
  },
  errors: {
    invalidConfiguration: { en: "Invalid configuration", fr: "Configuration invalide" },
    invalidConfigurationDetail: {
      en: "The card configuration is invalid. Correct it and try again.",
      fr: "La configuration de la carte est invalide. Corrigez-la, puis réessayez.",
    },
    unknown: {
      en: "An unknown error occurred. Reload the card. If the problem persists, check the console.",
      fr: "Une erreur inconnue s’est produite. Rechargez la carte. Si le problème persiste, vérifiez la console.",
    },
    loadFailed: { en: "Failed to load map", fr: "Échec du chargement de la carte" },
    retry: { en: "Retry", fr: "Réessayer" },
  },
  cast: {
    cors: {
      en: "Cast — CORS restrictions blocked map resources. Use the built-in map for Cast or configure the required headers.",
      fr: "Cast — requête réseau bloquée dans cet environnement. Utilisez la carte intégrée pour Cast ou configurez les en-têtes requis.",
    },
    resourceLoad: {
      en: "Cast — map resources could not be loaded. Use the built-in map for Cast or check network access.",
      fr: "Cast — impossible de charger les ressources de la carte. Utilisez la carte intégrée pour Cast ou vérifiez l’accès réseau.",
    },
    litUnavailable: {
      en: "Cast — card could not be initialized. Use the built-in map for Cast or check Home Assistant compatibility.",
      fr: "Cast — impossible d’initialiser la carte. Utilisez la carte intégrée pour Cast ou vérifiez la compatibilité Home Assistant.",
    },
    networkRestricted: {
      en: "Cast — Network access is restricted. Use the built-in map for Cast or check network settings.",
      fr: "Cast — accès réseau restreint. Utilisez la carte intégrée pour Cast ou vérifiez les paramètres réseau.",
    },
    unknown: {
      en: "Cast — an error occurred loading the map. Use the built-in map for Cast.",
      fr: "Cast — carte indisponible. Utilisez la carte intégrée pour Cast.",
    },
    hint: { en: "For Cast devices, consider using the built-in map card.", fr: "Sur les appareils Cast, utilisez la carte intégrée." },
  },
  map: {
    title: { en: "Map", fr: "Carte" },
    skip: { en: "Skip map content", fr: "Ignorer le contenu de la carte" },
    loading: { en: "Loading map", fr: "Chargement de la carte…" },
    loadingBase: { en: "Loading base map…", fr: "Chargement du fond de carte…" },
    interactiveName: {
      en: "Interactive emergency map. Use arrow keys to pan, plus and minus to zoom.",
      fr: "Carte d’urgence interactive. Utilisez les flèches pour déplacer la carte, plus et moins pour zoomer.",
    },
    markerHidden: { en: "Entity markers hidden at current zoom level", fr: "Repères masqués au niveau de zoom actuel" },
    markerVisible: { en: "Entity markers are visible again", fr: "Repères à nouveau visibles" },
    markerCountOne: { en: "1 entity marker displayed", fr: "1 repère affiché" },
    markerCountZero: { en: "No entity markers displayed", fr: "Aucun repère affiché" },
    markerCountMany: { en: "{count} entity markers displayed", fr: "{count} repères affichés" },
    incidentCoverageIncomplete: { en: "Incident coverage may be incomplete.", fr: "La couverture des incidents peut être incomplète." },
    zoomIn: { en: "Zoom in", fr: "Zoom avant" },
    zoomOut: { en: "Zoom out", fr: "Zoom arrière" },
    popupClose: { en: "Close popup", fr: "Fermer la fenêtre contextuelle" },
    warningLocations: { en: "Warning locations", fr: "Emplacements des alertes" },
    peopleDevices: { en: "People and devices", fr: "Personnes et appareils" },
  },
} as const;

export type CardStringPath = keyof typeof CARD_STRINGS;
export type CardStringPair = { readonly en: string; readonly fr: string };
export function cardText(pair: CardStringPair, locale?: CardLocale): string {
  return locale?.language?.toLowerCase().startsWith("fr") ? pair.fr : pair.en;
}

export function cardFormat(pair: CardStringPair, locale: CardLocale | undefined, values: Record<string, string | number>): string {
  return cardText(pair, locale).replace(/\{(\w+)\}/gu, (_match, key: string) => String(values[key] ?? `{${key}}`));
}
