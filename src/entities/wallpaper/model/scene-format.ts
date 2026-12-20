export const sceneMime = 'application/x-sombra-workshop-scene';

export const sceneAssetUrl = (id: string) => 'sombra-scene:' + id;
export const readSceneAssetId = (url: string) => /^sombra-scene:([a-f0-9]{32})$/.exec(url)?.[1];
