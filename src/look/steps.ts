// What a chat may ask the browser to do, one step for each word of the command.

export type Step =
  | { do: 'click'; at?: { x: number; y: number }; selector?: string; text?: string }
  | { do: 'type' | 'key' | 'js'; what: string }
  | { do: 'wait'; seconds: number }
  | { do: 'size'; width: number; height: number }
  | { do: 'picture'; name: string };

const LONGEST = 60;

export const HELP = `Use the project in a real browser, without a window:
  look <address> [step] [step] ...
The steps, each in quotes, are done one after the other:
  "click Buy"        what is visible and says "Buy"
  "click #shop .buy" a CSS selector, if it starts with # . or [
  "click 400,300"    a place in the window
  "type 5 km"        into the field that was clicked
  "key Enter"        one key, such as Escape, ArrowLeft or b
  "wait 3"           seconds
  "size 1024x700"    the size of the window. It begins with 1280x800
  "js state.money"   prints what this JavaScript gives in the page
  "picture shop"     saves a picture with this name
At the end it always saves a picture, and prints what the page says, its errors, and what is cut off or covered.`;

/** One step, or what is wrong with it. */
export function stepIn(words: string): Step | string {
  const [, name = '', rest = ''] = /^\s*(\S+)\s*([\s\S]*?)\s*$/.exec(words) ?? [];
  switch (name.toLowerCase()) {
    case 'click': {
      const at = /^(\d+)\s*,\s*(\d+)$/.exec(rest);
      if (at) return { do: 'click', at: { x: Number(at[1]), y: Number(at[2]) } };
      if (!rest) return '"click" needs a text, a selector or a place';
      return /^[#.[]/.test(rest) ? { do: 'click', selector: rest } : { do: 'click', text: rest };
    }
    case 'type':
    case 'key':
    case 'js':
      return rest ? { do: name.toLowerCase() as 'type', what: rest } : `"${name}" needs something behind it`;
    case 'wait': {
      const seconds = Number(rest.replace(/\s*s(ec\w*)?$/, ''));
      return rest && seconds >= 0 && seconds <= LONGEST ? { do: 'wait', seconds } : `"wait" needs a number of seconds, at most ${LONGEST}`;
    }
    case 'size': {
      const size = /^(\d{3,4})\s*[x, ]\s*(\d{3,4})$/.exec(rest);
      return size ? { do: 'size', width: Number(size[1]), height: Number(size[2]) } : '"size" looks like this: "size 1024x700"';
    }
    case 'picture':
      return { do: 'picture', name: rest.replace(/\.png$/i, '').replace(/[^\p{L}\p{N}_-]+/gu, '-') || 'picture' };
  }
  return `"${words}" is no step`;
}
