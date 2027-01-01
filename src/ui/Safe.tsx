import { Component, type ReactNode } from 'react'
import { Empty } from './bits'

/** A page that cannot be drawn says so, with the rest of the app still there, instead of leaving the whole window white. */
export class Safe extends Component<{ at: string; children: ReactNode }, { broken: boolean; at: string }> {
  state = { broken: false, at: this.props.at }
  static getDerivedStateFromError() { return { broken: true } }
  /** Another page gets its own chance; the same page is not built anew. */
  static getDerivedStateFromProps({ at }: { at: string }, state: { broken: boolean; at: string }) { return at === state.at ? null : { broken: false, at } }
  render() {
    return this.state.broken ? <Empty icon="file" title="This page could not be shown"><p>Your files are all still there. Go back to the library and try again.</p><a className="pill solid" href="#/">Library</a></Empty> : this.props.children
  }
}
