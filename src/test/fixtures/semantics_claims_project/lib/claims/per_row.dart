import 'package:flutter/material.dart';

/// A project class that is no widget: what it does with the widget it is handed is its own business.
class AppNav {
  static void to(BuildContext context, Widget target) {
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => target));
  }
}

/// One control with an identifier of its own.
class RowStatus extends StatelessWidget {
  const RowStatus({super.key});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'claims.rows.status',
      child: InkWell(onTap: () {}, child: const Text('paid')),
    );
  }
}

/// Two controls with literal identifiers and no parameter: a container wherever it is built.
class RowActions extends StatelessWidget {
  const RowActions({super.key});

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Semantics(
          identifier: 'claims.rows.actions.pay',
          child: TextButton(onPressed: () {}, child: const Text('Pay')),
        ),
        Semantics(
          identifier: 'claims.rows.actions.skip',
          child: TextButton(onPressed: () {}, child: const Text('Skip')),
        ),
      ],
    );
  }
}

/// Layout only: it has no control of its own, but it builds the actions.
class RowBody extends StatelessWidget {
  const RowBody({super.key});

  @override
  Widget build(BuildContext context) {
    return const Padding(padding: EdgeInsets.all(8), child: RowActions());
  }
}

/// What a row opens. None of these is built once per row.
class RowDetails extends StatelessWidget {
  const RowDetails({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: 'claims.rows.details.close',
          child: TextButton(onPressed: () {}, child: const Text('Close')),
        ),
        Semantics(
          identifier: 'claims.rows.details.share',
          child: TextButton(onPressed: () {}, child: const Text('Share')),
        ),
      ],
    );
  }
}

class RowOptions extends StatelessWidget {
  const RowOptions({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: 'claims.rows.options.edit',
          child: TextButton(onPressed: () {}, child: const Text('Edit')),
        ),
        Semantics(
          identifier: 'claims.rows.options.remove',
          child: TextButton(onPressed: () {}, child: const Text('Remove')),
        ),
      ],
    );
  }
}

class RowHistory extends StatelessWidget {
  const RowHistory({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: 'claims.rows.history.older',
          child: TextButton(onPressed: () {}, child: const Text('Older')),
        ),
        Semantics(
          identifier: 'claims.rows.history.newer',
          child: TextButton(onPressed: () {}, child: const Text('Newer')),
        ),
      ],
    );
  }
}

class RowReceipt extends StatelessWidget {
  const RowReceipt({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: 'claims.rows.receipt.print',
          child: TextButton(onPressed: () {}, child: const Text('Print')),
        ),
        Semantics(
          identifier: 'claims.rows.receipt.mail',
          child: TextButton(onPressed: () {}, child: const Text('Mail')),
        ),
      ],
    );
  }
}

class RowNote extends StatelessWidget {
  const RowNote({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: 'claims.rows.note.save',
          child: TextButton(onPressed: () {}, child: const Text('Save')),
        ),
        Semantics(
          identifier: 'claims.rows.note.discard',
          child: TextButton(onPressed: () {}, child: const Text('Discard')),
        ),
      ],
    );
  }
}

/// The row: several controls, so the call that builds it is no finding and its controls are listed here.
class PaymentRow extends StatelessWidget {
  const PaymentRow({super.key, required this.name, required this.onOpen, this.retry});

  final String name;
  final VoidCallback onOpen;
  final VoidCallback? retry;

  void _openDetails(BuildContext context) =>
      Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const RowDetails()));

  Widget _more(BuildContext context) {
    return Semantics(
      identifier: 'claims.rows.payment.more',
      child: TextButton(onPressed: () => _openDetails(context), child: const Text('More')),
    );
  }

  @override
  Widget build(BuildContext context) {
    // Kept in a local and shown from a handler: built when the row is tapped, not with the row.
    const note = RowNote();
    return Row(
      children: [
        Semantics(
          identifier: 'claims.rows.payment.open',
          child: InkWell(onTap: onOpen, child: Text(name)),
        ),
        Semantics(
          identifier: 'claims.rows.payment.$name.copy',
          child: IconButton(onPressed: () {}, icon: const Icon(Icons.copy)),
        ),
        const RowStatus(),
        const RowBody(),
        _more(context),
        Semantics(
          identifier: 'claims.rows.payment.options',
          child: IconButton(
            onPressed: () => showModalBottomSheet<void>(context: context, builder: (_) => const RowOptions()),
            icon: const Icon(Icons.more_vert),
          ),
        ),
        Semantics(
          identifier: 'claims.rows.payment.history',
          child: RetryBox(retry: () => AppNav.to(context, const RowHistory())),
        ),
        Semantics(
          identifier: 'claims.rows.payment.receipt',
          child: RetryBox(retry: () => present(context, const RowReceipt())),
        ),
        // A plain class that is handed a widget: whoever reads the spec decides when the widget is built.
        Semantics(
          identifier: 'claims.rows.payment.share',
          child: SpecLink(spec: RouteSpec(page: const RowShare())),
        ),
        // A helper of some package that shows what it is handed, and a route that is built and kept for later.
        Semantics(
          identifier: 'claims.rows.payment.terms',
          child: RetryBox(retry: () => Modals.show(context, const RowTerms())),
        ),
        Semantics(
          identifier: 'claims.rows.payment.limits',
          child: RouteLink(route: MaterialPageRoute<void>(builder: (_) => const RowLimits())),
        ),
        // A dialog written in the handler itself.
        Semantics(
          identifier: 'claims.rows.payment.$name.confirm',
          child: IconButton(
            onPressed: () => showDialog<void>(
              context: context,
              builder: (_) => AlertDialog(
                actions: [
                  Semantics(
                    identifier: 'claims.rows.payment.confirm.yes',
                    child: TextButton(onPressed: () {}, child: const Text('Yes, pay')),
                  ),
                ],
              ),
            ),
            icon: const Icon(Icons.check),
          ),
        ),
        Semantics(
          identifier: 'claims.rows.payment.note',
          child: IconButton(
            onPressed: () => showDialog<void>(context: context, builder: (_) => note),
            icon: const Icon(Icons.note),
          ),
        ),
      ],
    );
  }
}

class RouteSpec {
  const RouteSpec({required this.page});

  final Widget page;
}

class SpecLink extends StatelessWidget {
  const SpecLink({super.key, required this.spec});

  final RouteSpec spec;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => spec.page)),
      child: const Icon(Icons.share),
    );
  }
}

class RowShare extends StatelessWidget {
  const RowShare({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: 'claims.rows.share.link',
          child: TextButton(onPressed: () {}, child: const Text('Copy link')),
        ),
        Semantics(
          identifier: 'claims.rows.share.image',
          child: TextButton(onPressed: () {}, child: const Text('Save image')),
        ),
      ],
    );
  }
}

class RouteLink extends StatelessWidget {
  const RouteLink({super.key, required this.route});

  final Route<void> route;

  @override
  Widget build(BuildContext context) {
    return InkWell(onTap: () => Navigator.of(context).push(route), child: const Icon(Icons.rule));
  }
}

class RowTerms extends StatelessWidget {
  const RowTerms({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: 'claims.rows.terms.accept',
          child: TextButton(onPressed: () {}, child: const Text('Accept terms')),
        ),
        Semantics(
          identifier: 'claims.rows.terms.decline',
          child: TextButton(onPressed: () {}, child: const Text('Decline terms')),
        ),
      ],
    );
  }
}

class RowLimits extends StatelessWidget {
  const RowLimits({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: 'claims.rows.limits.raise',
          child: TextButton(onPressed: () {}, child: const Text('Raise limit')),
        ),
        Semantics(
          identifier: 'claims.rows.limits.lower',
          child: TextButton(onPressed: () {}, child: const Text('Lower limit')),
        ),
      ],
    );
  }
}

void present(BuildContext context, Widget target) {
  showDialog<void>(context: context, builder: (_) => target);
}

/// Takes its handler under a name that does not start with `on`.
class RetryBox extends StatelessWidget {
  const RetryBox({super.key, required this.retry});

  final VoidCallback retry;

  @override
  Widget build(BuildContext context) {
    return InkWell(onTap: retry, child: const Icon(Icons.refresh));
  }
}

/// The same kind of row, built once on a page.
class SummaryRow extends StatelessWidget {
  const SummaryRow({super.key});

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Semantics(
          identifier: 'claims.rows.summary.open',
          child: InkWell(onTap: () {}, child: const Text('Summary')),
        ),
        Semantics(
          identifier: 'claims.rows.summary.export',
          child: IconButton(onPressed: () {}, icon: const Icon(Icons.download)),
        ),
      ],
    );
  }
}

/// Built by the item builder for the first item only.
class ListHeader extends StatelessWidget {
  const ListHeader({super.key});

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Semantics(
          identifier: 'claims.rows.header.sort',
          child: TextButton(onPressed: () {}, child: const Text('Sort')),
        ),
        Semantics(
          identifier: 'claims.rows.header.filter',
          child: TextButton(onPressed: () {}, child: const Text('Filter')),
        ),
      ],
    );
  }
}

/// One per message, through a helper method of the list.
class MessageBubble extends StatefulWidget {
  const MessageBubble({super.key, required this.text});

  final String text;

  @override
  State<MessageBubble> createState() => _MessageBubbleState();
}

class _MessageBubbleState extends State<MessageBubble> {
  @override
  Widget build(BuildContext context) {
    return Row(children: [_play(), _seek()]);
  }

  Widget _play() {
    return Semantics(
      identifier: 'claims.rows.bubble.play',
      child: InkWell(onTap: () {}, child: const Icon(Icons.play_arrow)),
    );
  }

  Widget _seek() {
    return Semantics(
      identifier: 'claims.rows.bubble.seek',
      child: Slider(value: 0, onChanged: (_) {}),
    );
  }
}

/// A box whose edit button is built only where a call asks for it.
class TitledBox extends StatelessWidget {
  const TitledBox({super.key, required this.child, this.showEdit = false, this.pinned = false});

  final Widget child;
  final bool showEdit;
  final bool pinned;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        if (showEdit)
          Semantics(
            identifier: 'claims.rows.box.edit',
            child: IconButton(onPressed: () {}, icon: const Icon(Icons.edit)),
          ),
        if (pinned)
          Semantics(
            identifier: 'claims.rows.box.unpin',
            child: IconButton(onPressed: () {}, icon: const Icon(Icons.push_pin)),
          ),
        if (showEdit) const BoxMenu(),
        child,
      ],
    );
  }
}

class BoxMenu extends StatelessWidget {
  const BoxMenu({super.key});

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Semantics(
          identifier: 'claims.rows.box.menu.rename',
          child: TextButton(onPressed: () {}, child: const Text('Rename')),
        ),
        Semantics(
          identifier: 'claims.rows.box.menu.archive',
          child: TextButton(onPressed: () {}, child: const Text('Archive')),
        ),
      ],
    );
  }
}

/// A row that knows its position: the first one gets a control the others do not have.
class RankedRow extends StatelessWidget {
  const RankedRow({super.key, required this.position, required this.name});

  final int position;
  final String name;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Semantics(
          identifier: 'claims.rows.ranked.open',
          child: InkWell(onTap: () {}, child: Text(name)),
        ),
        if (position == 0)
          Semantics(
            identifier: 'claims.rows.ranked.crown',
            child: IconButton(onPressed: () {}, icon: const Icon(Icons.star)),
          ),
        if (position == 0) const BoxMenu(),
      ],
    );
  }
}

/// A card with controls that a flag switches off: the list builds the compact card, without the reveal button and the chip.
class CardFace extends StatelessWidget {
  const CardFace({super.key, required this.name, this.compact = false, this.showChip = true});

  final String name;
  final bool compact;
  final bool showChip;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        if (!compact)
          Semantics(
            identifier: 'claims.rows.card.reveal',
            child: IconButton(onPressed: () {}, icon: const Icon(Icons.visibility)),
          ),
        if (showChip)
          Semantics(
            identifier: 'claims.rows.card.chip',
            child: IconButton(onPressed: () {}, icon: const Icon(Icons.memory)),
          ),
        Semantics(
          identifier: 'claims.rows.card.select',
          child: InkWell(onTap: () {}, child: Text('card $name')),
        ),
      ],
    );
  }
}

/// One page of a pager: its neighbours are not on screen with it.
class IntroSlide extends StatelessWidget {
  const IntroSlide({super.key, required this.title});

  final String title;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Text(title),
        Semantics(
          identifier: 'claims.rows.slide.next',
          child: TextButton(onPressed: () {}, child: const Text('Next')),
        ),
        Semantics(
          identifier: 'claims.rows.slide.skip',
          child: TextButton(onPressed: () {}, child: const Text('Skip intro')),
        ),
      ],
    );
  }
}

/// A page kept in a stack of pages: never a row, whatever builds it.
class ArchivePage extends StatelessWidget {
  const ArchivePage({super.key, required this.name});

  final String name;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: 'claims.rows.archive.restore',
          child: TextButton(onPressed: () {}, child: Text('Restore $name')),
        ),
        Semantics(
          identifier: 'claims.rows.archive.purge',
          child: TextButton(onPressed: () {}, child: Text('Purge $name')),
        ),
      ],
    );
  }
}

/// A widget class with a lower-case name is a row like any other.
// ignore: camel_case_types
class legacyRow extends StatelessWidget {
  const legacyRow({super.key, required this.name});

  final String name;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Semantics(
          identifier: 'claims.rows.legacy.open',
          child: InkWell(onTap: () {}, child: Text('legacy $name')),
        ),
        Semantics(
          identifier: 'claims.rows.legacy.remove',
          child: IconButton(onPressed: () {}, icon: const Icon(Icons.close)),
        ),
      ],
    );
  }
}
