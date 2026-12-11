import { interpret } from '../_shared/handlers.ts';
import { serve } from '../_shared/http.ts';

serve((d, body) => interpret(d, body));
