import { lessonSpeak } from '../_shared/handlers.ts';
import { serve } from '../_shared/http.ts';

serve((d, body) => lessonSpeak(d, body));
