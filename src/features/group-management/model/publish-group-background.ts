import {groupService} from '@/entities/group';
import {prepareBackgroundImage} from '@/shared/lib/background-image';
import {bytesDataUrl} from '@/shared/lib/image-crop';

export async function publishGroupBackground(group: string, file?: File, isActive = () => true) {
 const image = file ? await prepareBackgroundImage(file, 1600, 1024 * 1024) : undefined;
 const data = image ? bytesDataUrl(new Uint8Array(await image.arrayBuffer()), image.type) : '';
 if (!isActive()) return;
 await groupService.setBackground(group, data);
}
