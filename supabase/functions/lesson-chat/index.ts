import { lessonChat } from '../_shared/handlers.ts';
import { serve } from '../_shared/http.ts';

serve((d, body) => lessonChat(d, body));
