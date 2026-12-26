import {Button} from '@/components/motion/button/base';
import {CircleAlert} from './icons';
import {localize,t} from './i18n';
import type {AISelection} from './ai-channels';

export function ModelMigrationNotice({notice,onDismiss}:{notice:AISelection['notice'];onDismiss:()=>void}){
  if(!notice)return null;
  return <div className="model-migration-notice" role="status"><CircleAlert size={15}/><span>{localize(notice.message)}</span><Button variant="ghost" size="sm" onClick={onDismiss}>{t('知道了')}</Button></div>;
}
