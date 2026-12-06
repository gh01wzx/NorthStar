import { writeAiFolder } from '../../src/client/insights.ts';

export const updateAiFolder = () => writeAiFolder(document.documentElement.lang === 'zh-CN' ? 'zh-CN' : 'en');
