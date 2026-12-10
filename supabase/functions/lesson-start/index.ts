import { lessonStart } from '../_shared/handlers.ts';
import { serve } from '../_shared/http.ts';

serve((d) => lessonStart(d));
