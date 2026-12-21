( function ( wp, config ) {
	'use strict';

	if ( ! wp || ! config ) {
		return;
	}

	var el = wp.element.createElement;
	var useEffect = wp.element.useEffect;
	var useRef = wp.element.useRef;
	var useState = wp.element.useState;
	var useSelect = wp.data.useSelect;
	var registerPlugin = wp.plugins.registerPlugin;
	var PluginSidebar = ( wp.editor && wp.editor.PluginSidebar ) ||
		( wp.editPost && wp.editPost.PluginSidebar );
	var Button = wp.components.Button;
	var CheckboxControl = wp.components.CheckboxControl;
	var __ = wp.i18n.__;

	if ( ! PluginSidebar ) {
		return;
	}

	var sidebarName = 'llm-markdown-editor-tools/markdown';
	function getMarkdown() {
		return fetch( config.markdownUrl, {
			credentials: 'omit',
			headers: { Accept: 'text/markdown' }
		} ).then( function ( response ) {
			return response.text().then( function ( text ) {
				if ( ! response.ok ) {
					var responseError = new Error( __( 'Markdown returned HTTP', 'llm-markdown' ) + ' ' + response.status + '.' );
					responseError.httpStatus = response.status;
					throw responseError;
				}

				if ( ! text.trim() ) {
					throw new Error( __( 'The Markdown response was empty.', 'llm-markdown' ) );
				}

				return { status: response.status, text: text };
			} );
		} );
	}

	function getHtml() {
		if ( ! config.canonicalUrl ) {
			return Promise.resolve( null );
		}
		return fetch( config.canonicalUrl, {
			credentials: 'omit',
			headers: { Accept: 'text/html' }
		} ).then( function ( response ) {
			if ( ! response.ok || !( response.headers.get( 'Content-Type' ) || '' ).match( /text\/html|application\/xhtml\+xml/i ) ) {
				return null;
			}
			return response.text();
		} ).catch( function () { return null; } );
	}

	function copyText( text ) {
		if ( navigator.clipboard && window.isSecureContext ) {
			return navigator.clipboard.writeText( text );
		}

		return new Promise( function ( resolve, reject ) {
			var field = document.createElement( 'textarea' );
			field.value = text;
			field.setAttribute( 'readonly', '' );
			field.style.position = 'fixed';
			field.style.opacity = '0';
			document.body.appendChild( field );
			field.select();

			try {
				if ( ! document.execCommand( 'copy' ) ) {
					throw new Error( __( 'The browser blocked clipboard access.', 'llm-markdown' ) );
				}
				resolve();
			} catch ( error ) {
				reject( error );
			} finally {
				document.body.removeChild( field );
			}
		} );
	}

	function outputMetrics( text, status, html ) {
		var body = text.replace( /^---\s*\n[\s\S]*?\n---\s*\n?/, '' ).trim();
		var words = body ? body.split( /\s+/ ).filter( Boolean ).length : 0;
		var htmlTokens = html && html.trim() ? Math.ceil( html.length / 4 ) : null;

		return {
			status: status,
			words: words,
			tokens: Math.ceil( text.length / 4 ),
			htmlTokens: htmlTokens
		};
	}

	function HelpHint( props ) {
		var openState = useState( false );
		var open = openState[ 0 ];
		var setOpen = openState[ 1 ];

		return el( 'sup', {
			className: 'llmmd-help-hint',
			onMouseEnter: function () { setOpen( true ); },
			onMouseLeave: function ( event ) {
				if ( ! event.currentTarget.contains( document.activeElement ) ) {
					setOpen( false );
				}
			},
			onFocus: function () { setOpen( true ); },
			onBlur: function ( event ) {
				if ( ! event.currentTarget.contains( event.relatedTarget ) ) {
					setOpen( false );
				}
			},
			onKeyDown: function ( event ) {
				if ( event.key === 'Escape' ) {
					setOpen( false );
					event.stopPropagation();
				}
			}
		},
			el( 'button', { type: 'button', className: 'llmmd-help-hint__button',
				'aria-label': props.label, 'aria-expanded': open,
				'aria-controls': props.id, 'aria-describedby': open ? props.id : undefined,
				onClick: function () { setOpen( true ); } }, '[?]' ),
			open && el( 'span', { id: props.id, role: 'tooltip', className: 'llmmd-help-hint__text' }, props.text )
		);
	}

	function UrlIcon( props ) {
		return el( 'svg', {
			width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none',
			stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round',
			strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false'
		}, props.copy ? [
			el( 'path', { key: 'back', d: 'M9 16v4a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2h-4' } ),
			el( 'rect', { key: 'front', x: 2, y: 2, width: 14, height: 14, rx: 2 } )
		] : el( 'path', { d: 'M14 3h7v7M21 3 10 14M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5' } ) );
	}

	function UrlActions( props ) {
		return el( 'span', { className: 'llmmd-url-actions' },
			el( 'a', { href: props.url, target: '_blank', rel: 'noopener noreferrer',
				className: 'llmmd-url-actions__icon',
				title: props.launchLabel, 'aria-label': props.launchLabel }, __( 'Launch', 'llm-markdown' ), el( UrlIcon, { copy: false } ) ),
			el( 'button', { type: 'button', className: 'llmmd-url-actions__icon',
				title: props.copyLabel, 'aria-label': props.copyLabel,
				onClick: function () { props.onCopy( props.url ); } }, __( 'Copy', 'llm-markdown' ), el( UrlIcon, { copy: true } ) )
		);
	}

	function TokenComparison( props ) {
		var metrics = props.metrics;
		var maximum = Math.max( metrics.htmlTokens || 0, metrics.tokens, 1 );
		var change = metrics.htmlTokens === null ? null :
			( 1 - metrics.tokens / metrics.htmlTokens ) * 100;

		function bar( label, tokens, type ) {
			return el( 'div', { className: 'llmmd-token-comparison__item' },
				el( 'div', { className: 'llmmd-token-comparison__label' },
					el( 'span', null, label ),
					el( 'strong', null, tokens === null ? '—' : tokens.toLocaleString() )
				),
				el( 'div', { className: 'llmmd-token-comparison__track', 'aria-hidden': true },
					el( 'div', { className: 'llmmd-token-comparison__bar llmmd-token-comparison__bar--' + type,
						style: { width: ( ( tokens || 0 ) / maximum * 100 ) + '%' } } )
				)
			);
		}

		return el( 'section', { className: 'llmmd-token-comparison', 'aria-label': __( 'Estimated input tokens', 'llm-markdown' ) },
			el( 'h3', null, __( 'Estimated input tokens', 'llm-markdown' ),
				el( HelpHint, {
					id: 'llmmd-token-help',
					label: __( 'About estimated input tokens', 'llm-markdown' ),
					text: __( 'Tokens are units of text an AI model reads. Both estimates use roughly 4 characters per token; actual counts vary by model and language. Compares full public HTML, including markup and page furniture, with the complete Markdown response. Estimates describe input size, not AI billing.', 'llm-markdown' )
				} )
			),
			bar( __( 'Original HTML', 'llm-markdown' ), metrics.htmlTokens, 'html' ),
			bar( __( 'Markdown', 'llm-markdown' ), metrics.tokens, 'markdown' ),
			el( 'p', { className: 'llmmd-token-comparison__result' }, change === null ?
				__( 'HTML comparison unavailable.', 'llm-markdown' ) :
				wp.i18n.sprintf( change < 0 ?
					/* translators: %s: estimated percentage increase in token count. */
					__( '%s%% estimated increase', 'llm-markdown' ) :
					/* translators: %s: estimated percentage reduction in token count. */
					__( '%s%% estimated reduction', 'llm-markdown' ),
					Math.abs( change ).toLocaleString( undefined, { maximumFractionDigits: 1 } ) )
			)
		);
	}

	function SummaryRow( props ) {
		return el(
			'tr',
			null,
			el( 'th', { scope: 'row' }, props.label ),
			el( 'td', null, props.value )
		);
	}

	function MarkdownSidebar() {
		var editorState = useSelect( function ( select ) {
			var editPost = select( 'core/edit-post' );
			var editor = select( 'core/editor' );
			var activeSidebar = editPost && editPost.getActiveGeneralSidebarName ?
				editPost.getActiveGeneralSidebarName() : '';

			return {
				isOpen: activeSidebar === sidebarName,
				isDirty: editor && editor.isEditedPostDirty ? editor.isEditedPostDirty() : false,
				isSaving: editor && editor.isSavingPost ? editor.isSavingPost() : false,
				isAutosaving: editor && editor.isAutosavingPost ? editor.isAutosavingPost() : false,
				didSave: editor && editor.didPostSaveRequestSucceed ? editor.didPostSaveRequestSucceed() : false,
				meta: editor && editor.getEditedPostAttribute ? ( editor.getEditedPostAttribute( 'meta' ) || {} ) : {}
			};
		}, [] );
		var statusState = useState( {
			loading: false,
			checked: false,
			error: '',
			metrics: null,
			responseStatus: null,
			text: ''
		} );
		var status = statusState[ 0 ];
		var setStatus = statusState[ 1 ];
		var copyState = useState( '' );
		var copyMessage = copyState[ 0 ];
		var setCopyMessage = copyState[ 1 ];
		var previewState = useState( false );
		var showPreview = previewState[ 0 ];
		var setShowPreview = previewState[ 1 ];
		var wasDirty = useRef( editorState.isDirty );
		var wasSaving = useRef( editorState.isSaving );
		var savedExclusionState = useState( Boolean( config.excluded ) );
		var savedExcluded = savedExclusionState[ 0 ];
		var setSavedExcluded = savedExclusionState[ 1 ];
		var hasEditedExclusion = Object.prototype.hasOwnProperty.call( editorState.meta, config.metaKey );
		var isExcluded = hasEditedExclusion ? Boolean( editorState.meta[ config.metaKey ] ) : Boolean( config.excluded );
		var available = Boolean( config.eligible && config.markdownUrl && ! savedExcluded );

		function checkMarkdown() {
			if ( ! available || status.loading ) {
				return;
			}

			setStatus( { loading: true, checked: false, error: '', metrics: null, responseStatus: null, text: '' } );
			Promise.all( [ getMarkdown(), getHtml() ] ).then( function ( results ) {
				var result = results[ 0 ];
				setStatus( {
					loading: false,
					checked: true,
					error: '',
					metrics: outputMetrics( result.text, result.status, results[ 1 ] ),
					responseStatus: result.status,
					text: result.text
				} );
			} ).catch( function ( error ) {
				setStatus( {
					loading: false,
					checked: true,
					error: error.message || __( 'Markdown could not be retrieved.', 'llm-markdown' ),
					metrics: null,
					responseStatus: error.httpStatus || null,
					text: ''
				} );
			} );
		}

		function copyMarkdown() {
			setCopyMessage( __( 'Copying…', 'llm-markdown' ) );
			( status.text ? Promise.resolve( status.text ) : getMarkdown().then( function ( result ) {
				return result.text;
			} ) ).then( function ( text ) {
				return copyText( text );
			} ).then( function () {
				setCopyMessage( __( 'Markdown copied.', 'llm-markdown' ) );
			} ).catch( function ( error ) {
				setCopyMessage( error.message || __( 'Markdown could not be copied.', 'llm-markdown' ) );
			} );
		}

		function copyUrl( url ) {
			setCopyMessage( __( 'Copying…', 'llm-markdown' ) );
			copyText( url ).then( function () {
				setCopyMessage( __( 'URL copied.', 'llm-markdown' ) );
			} ).catch( function ( error ) {
				setCopyMessage( error.message || __( 'URL could not be copied.', 'llm-markdown' ) );
			} );
		}

		function setExcluded( value ) {
			var nextMeta = Object.assign( {}, editorState.meta );
			nextMeta[ config.metaKey ] = Boolean( value );
			wp.data.dispatch( 'core/editor' ).editPost( { meta: nextMeta } );
			setCopyMessage( '' );
			setShowPreview( false );
		}

		useEffect( function () {
			var completedSave = wasSaving.current
				&& ! editorState.isSaving
				&& ! editorState.isAutosaving
				&& editorState.didSave;

			if ( completedSave ) {
				setSavedExcluded( isExcluded );
				setStatus( {
					loading: false,
					checked: false,
					error: '',
					metrics: null,
					responseStatus: null,
					text: ''
				} );
				setShowPreview( false );
			}

			wasSaving.current = editorState.isSaving;
		}, [ editorState.isSaving, editorState.isAutosaving, editorState.didSave, isExcluded ] );

		useEffect( function () {
			var savedAfterEditing = wasDirty.current && ! editorState.isDirty;

			if (
				editorState.isOpen
				&& config.eligible
				&& ! isExcluded
				&& ! savedExcluded
				&& ! status.loading
				&& ( ! status.checked || savedAfterEditing )
			) {
				checkMarkdown();
			}

			wasDirty.current = editorState.isDirty;
		}, [ editorState.isOpen, editorState.isDirty, isExcluded, savedExcluded ] );

		var statusLabel = available ? __( 'Available', 'llm-markdown' ) : __( 'Unavailable', 'llm-markdown' );
		var statusClass = available ? 'available' : 'unavailable';
		var exclusionPending = isExcluded !== savedExcluded;
		if ( exclusionPending ) {
			statusLabel = __( 'Pending save', 'llm-markdown' );
			statusClass = 'checking';
		} else if ( isExcluded ) {
			statusLabel = __( 'Disabled', 'llm-markdown' );
			statusClass = 'unavailable';
		} else if ( status.loading ) {
			statusLabel = __( 'Checking…', 'llm-markdown' );
			statusClass = 'checking';
		} else if ( status.error ) {
			statusLabel = __( 'Failed', 'llm-markdown' );
			statusClass = 'error';
		} else if ( status.checked ) {
			statusLabel = __( 'Extracted', 'llm-markdown' );
			statusClass = 'extracted';
		}

		var statusPill = el(
			'span',
			{ className: 'llmmd-editor-panel__pill llmmd-editor-panel__pill--' + statusClass },
			statusLabel
		);
		var metrics = status.metrics;
		var emptyValue = '—';

		return el(
			PluginSidebar,
			{
				name: 'markdown',
				title: __( 'Markdown', 'llm-markdown' ),
				icon: 'editor-code'
			},
			el(
				'div',
				{ className: 'llmmd-editor-panel__content' },
				el(
					'table',
					{ className: 'llmmd-editor-panel__summary' },
					el(
						'tbody',
						null,
						el( SummaryRow, { label: __( 'Status', 'llm-markdown' ), value: el( 'span', { className: 'llmmd-status-inline' },
							status.responseStatus && el( 'span', null, status.responseStatus ),
							status.responseStatus && el( 'span', { 'aria-hidden': true }, '·' ), statusPill ) } ),
						el( SummaryRow, { label: el( 'span', null, __( 'Word count', 'llm-markdown' ),
							el( HelpHint, { id: 'llmmd-word-help', label: __( 'About word count', 'llm-markdown' ),
								text: __( 'Approximate words in the extracted Markdown. Below 300 words, the Low marker suggests reviewing whether readers have enough useful context. Short pages can be complete; this is a review prompt, not a quality score.', 'llm-markdown' ) } ) ), value: metrics ? el( 'span', null, metrics.words.toLocaleString(),
							metrics.words < 300 && el( 'span', { className: 'llmmd-editor-panel__pill llmmd-editor-panel__pill--unavailable llmmd-word-count-low' }, __( 'Low', 'llm-markdown' ) ) ) : emptyValue } ),
						el( SummaryRow, { label: __( 'Canonical URL', 'llm-markdown' ), value: config.canonicalUrl ?
							el( UrlActions, { url: config.canonicalUrl, launchLabel: __( 'Launch canonical URL in a new tab', 'llm-markdown' ), copyLabel: __( 'Copy canonical URL', 'llm-markdown' ), onCopy: copyUrl } ) : emptyValue } ),
						el( SummaryRow, { label: __( 'Markdown URL', 'llm-markdown' ), value: config.markdownUrl ?
							el( UrlActions, { url: config.markdownUrl, launchLabel: __( 'Launch Markdown URL in a new tab', 'llm-markdown' ), copyLabel: __( 'Copy Markdown URL', 'llm-markdown' ), onCopy: copyUrl } ) : emptyValue } )
					)
				),
				metrics && el( TokenComparison, { metrics: metrics } ),
				! config.eligible && el( 'p', { className: 'llmmd-editor-panel__message' }, config.message ),
				status.error && el( 'p', { className: 'llmmd-editor-panel__message llmmd-editor-panel__message--error' }, status.error ),
				editorState.isDirty && el(
					'p',
					{ className: 'llmmd-editor-panel__message' },
					__( 'Stats reflect the last save. Save changes to update them.', 'llm-markdown' )
				),
				el(
					'div',
					{ className: 'llmmd-actions' },
					el( Button, {
						variant: 'primary',
						onClick: copyMarkdown,
						disabled: ! available
					}, __( 'Copy Markdown', 'llm-markdown' ) ),
					el( Button, {
						variant: 'secondary',
						onClick: function () { setShowPreview( ! showPreview ); },
						disabled: ! available
					}, showPreview ? __( 'Hide Markdown', 'llm-markdown' ) : __( 'View Markdown', 'llm-markdown' ) )
				),
				showPreview && el( 'div', { className: 'llmmd-editor-panel__preview' },
					el( 'p', null, __( 'Last saved public Markdown', 'llm-markdown' ) ),
					status.loading ? el( 'p', null, __( 'Loading Markdown…', 'llm-markdown' ) ) :
						status.text ? el( 'pre', { tabIndex: 0 }, status.text ) :
							el( 'p', null, status.error || __( 'Markdown is not available yet.', 'llm-markdown' ) )
				),
				copyMessage && el( 'p', { className: 'llmmd-editor-panel__feedback', 'aria-live': 'polite' }, copyMessage ),
				el(
					'div',
					{ className: 'llmmd-editor-panel__exclusion' },
					el( CheckboxControl, {
						label: __( 'Disable Markdown for this content', 'llm-markdown' ),
						help: __( 'The normal HTML page remains available.', 'llm-markdown' ),
						checked: isExcluded,
						onChange: setExcluded
					} )
				)
			)
		);
	}

	registerPlugin( 'llm-markdown-editor-tools', {
		render: MarkdownSidebar,
		icon: 'editor-code'
	} );
}( window.wp, window.llmMarkdownEditorTools ) );
