import 'package:flutter/material.dart';

void _exitApp() {}

/// Calls its own constructor from a factory: that call is no second control.
class BackIcon extends StatelessWidget {
  const BackIcon({super.key, this.onTap});

  factory BackIcon.pop(BuildContext context) => BackIcon(onTap: () => Navigator.of(context).pop());

  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(onTap: onTap, child: const Icon(Icons.arrow_back));
  }
}

/// A named constructor that sets the handler itself.
class ExitIcon extends StatelessWidget {
  const ExitIcon({super.key, this.onTap});

  const ExitIcon.app({super.key}) : onTap = _exitApp;

  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(onTap: onTap, child: const Icon(Icons.close));
  }
}

/// The state keeps its own `visible`: the parameter only seeds it.
class NoticeBanner extends StatefulWidget {
  const NoticeBanner({super.key, this.visible = false});

  final bool visible;

  @override
  State<NoticeBanner> createState() => _NoticeBannerState();
}

class _NoticeBannerState extends State<NoticeBanner> {
  late bool visible = widget.visible;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        if (visible) IconButton(onPressed: () => setState(() => visible = false), icon: const Icon(Icons.close)),
      ],
    );
  }
}

/// One identifier parameter on two buttons that are on screen together.
class QuantityStepper extends StatelessWidget {
  const QuantityStepper({super.key, required this.semanticsIdentifier, required this.onLess, required this.onMore});

  final String semanticsIdentifier;
  final VoidCallback onLess;
  final VoidCallback onMore;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Semantics(
          identifier: semanticsIdentifier,
          child: IconButton(onPressed: onLess, icon: const Icon(Icons.remove)),
        ),
        Semantics(
          identifier: semanticsIdentifier,
          child: IconButton(onPressed: onMore, icon: const Icon(Icons.add)),
        ),
      ],
    );
  }
}

/// Writes its own identifier.
class SaveButton extends StatelessWidget {
  const SaveButton({super.key, required this.onPressed});

  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'claims.review.save',
      child: FilledButton(onPressed: onPressed, child: const Text('Save')),
    );
  }
}

/// Two widgets that build each other.
class TreeBranch extends StatelessWidget {
  const TreeBranch({super.key, required this.depth});

  final int depth;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        InkWell(onTap: () {}, child: Text('$depth')),
        if (depth > 0) TreeLeaf(depth: depth - 1),
      ],
    );
  }
}

class TreeLeaf extends StatelessWidget {
  const TreeLeaf({super.key, required this.depth});

  final int depth;

  @override
  Widget build(BuildContext context) => TreeBranch(depth: depth);
}

class ReviewCasesPage extends StatelessWidget {
  const ReviewCasesPage({super.key, required this.tabs, required this.current, required this.saved});

  final List<String> tabs;
  final String current;
  final bool saved;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: 'claims.review.back',
          child: BackIcon(onTap: () {}),
        ),
        BackIcon.pop(context),
        const BackIcon(),
        const ExitIcon.app(),
        const NoticeBanner(),
        QuantityStepper(semanticsIdentifier: 'claims.review.quantity', onLess: () {}, onMore: () {}),
        // The whole card is tappable: the surface lies on top.
        Stack(
          children: [
            const Placeholder(),
            Positioned.fill(child: InkWell(onTap: () => showAboutDialog(context: context))),
          ],
        ),
        // A menu builds its entries once.
        PopupMenuButton<String>(
          itemBuilder: (context) => [
            PopupMenuItem(
              value: 'share',
              child: Semantics(
                identifier: 'claims.review.share',
                child: ListTile(onTap: () {}, title: const Text('Share')),
              ),
            ),
          ],
        ),
        // One of the two is in the tree at a time.
        AnimatedCrossFade(
          firstChild: SaveButton(onPressed: () {}),
          secondChild: SaveButton(onPressed: () {}),
          crossFadeState: saved ? CrossFadeState.showSecond : CrossFadeState.showFirst,
          duration: const Duration(milliseconds: 200),
        ),
        // Never both.
        if (saved) SaveButton(onPressed: () => Navigator.of(context).pop()),
        if (!saved) SaveButton(onPressed: () => Navigator.of(context).maybePop()),
        // Only the current tab builds the control.
        for (final tab in tabs)
          if (tab == current)
            Semantics(
              identifier: 'claims.review.current_tab',
              child: InkWell(onTap: () {}, child: Text(tab)),
            ),
        const TreeBranch(depth: 2),
      ],
    );
  }
}
