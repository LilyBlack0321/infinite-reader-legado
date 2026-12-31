// Only the MV3 surface used by this extension.
declare namespace chrome {
  namespace runtime {
    const id: string
    function getManifest(): {version:string}
    interface Sender { url?: string; origin?: string; frameId?: number; id?: string }
    type Listener = (input: unknown, sender: Sender, reply: (value: unknown) => void) => boolean
    const onMessageExternal: { addListener(listener: Listener): void }
    const onMessage: { addListener(listener: Listener): void }
    function getURL(path: string): string
    function openOptionsPage(): Promise<void>
    function sendMessage(input: unknown): Promise<any>
  }
  namespace alarms {
    function create(name: string, config: {when:number}): void
    const onAlarm: { addListener(callback:(alarm:{name:string})=>void):void }
  }
  namespace i18n { function getUILanguage(): string }
  namespace action { const onClicked: { addListener(callback: () => void): void } }
  namespace storage {
    const onChanged: { addListener(callback: (changes:Record<string, unknown>, area:string) => void):void }
    namespace local {
      function setAccessLevel(options:{accessLevel:'TRUSTED_CONTEXTS'}):Promise<void>
      function get(key:string):Promise<Record<string,unknown>>
      function set(data:Record<string,unknown>):Promise<void>
      function remove(key:string|string[]):Promise<void>
    }
    namespace session {
      function get(key: string | string[]): Promise<Record<string, unknown>>
      function set(data: Record<string, unknown>): Promise<void>
      function clear(): Promise<void>
    }
  }
  namespace permissions {
    type Origins = { origins: string[] }
    function contains(perms: Origins): Promise<boolean>
    function request(perms: Origins): Promise<boolean>
    function remove(perms: Origins): Promise<boolean>
    function getAll(): Promise<{ origins?: string[] }>
    const onRemoved: { addListener(callback: () => void): void }
  }
}
